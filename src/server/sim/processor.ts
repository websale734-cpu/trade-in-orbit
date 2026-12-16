import "server-only";
import { db } from "../db";
import { notify } from "../notify/notifications";
import { getMinuteBarsSince } from "../market-data";
import { closeSidePrice, openSidePrice, orderSide } from "@/lib/sim/calc";
import {
  evaluateBars,
  evaluateLive,
  evaluateOrderBars,
  evaluateOrderLive,
  sideBars,
  type PositionOutcome,
} from "@/lib/sim/triggers";
import { metricsFrom, simBalance, valuePositions } from "./account";
import {
  allInstruments,
  conversionSymbols,
  feedOf,
  pricedQuotes,
  rateFor,
  tradingSettings,
  type PricedQuote,
} from "./core";
import { fillPendingOrder, fmtPrice, formatUsd, settleClose } from "./engine";
import type { CloseReason, Instrument } from "@/generated/prisma/client";

/**
 * The simulated trading engine's background run. Safe to call often and
 * concurrently: only one run executes at a time (claimed on the heartbeat row),
 * and every settlement re-checks state under a row lock.
 *
 * Runs are triggered by customers' terminals polling for prices (at most every
 * few seconds), by the cron job, and by staff from the admin overview. Because
 * a run may come late, positions are checked against the provider's 1-minute
 * price history since their last check, so stop loss, take profit and expiry
 * settle at the prices that actually occurred (rules in src/lib/sim/triggers.ts).
 *
 * If market data for an instrument is unavailable or stale, nothing is
 * settled for it at an invalid price: its checks resume when valid data (or
 * the missing history) arrives.
 */

const HEARTBEAT = "sim-engine";
/** A run within this window of the previous one is skipped. */
const MIN_INTERVAL_MS = 2_000;
/** A check older than this is treated as a gap (replayed from 1-minute bars). */
const CONTINUOUS_MS = 20_000;
/** How long to wait for missing price history before falling back to current prices only. */
const HISTORY_WAIT_MS = 6 * 3_600_000;

async function claim(): Promise<boolean> {
  const rows = await db.$queryRaw<{ key: string }[]>`
    INSERT INTO system_heartbeats (key, claimed_at) VALUES (${HEARTBEAT}, now())
    ON CONFLICT (key) DO UPDATE SET claimed_at = now()
    WHERE system_heartbeats.claimed_at < now() - make_interval(secs => ${MIN_INTERVAL_MS / 1000})
    RETURNING key`;
  return rows.length > 0;
}

export type EngineRunResult = {
  ran: boolean;
  checked?: number;
  closed?: number;
  filled?: number;
  expiredOrders?: number;
  stopOuts?: number;
  alerts?: number;
  errors?: string[];
  ms?: number;
};

const REASON_TEXT: Record<CloseReason, string> = {
  MANUAL: "closed",
  STOP_LOSS: "Stop loss hit",
  TAKE_PROFIT: "Take profit hit",
  TRAILING_STOP: "Trailing stop hit",
  EXPIRY: "Trade expired",
  STOP_OUT: "Stop out",
  ADMIN: "Closed by Trade In Orbit",
};

export async function runEngine(opts: { force?: boolean } = {}): Promise<EngineRunResult> {
  if (!opts.force && !(await claim())) return { ran: false };
  if (opts.force) await claim().catch(() => false);
  const started = Date.now();
  const errors: string[] = [];
  const res = { checked: 0, closed: 0, filled: 0, expiredOrders: 0, stopOuts: 0, alerts: 0 };
  try {
    const [positions, orders, alerts, all] = await Promise.all([
      db.simPosition.findMany({ where: { status: "OPEN" }, include: { instrument: true } }),
      db.simOrder.findMany({ where: { status: "PENDING" }, include: { instrument: true } }),
      db.tradingAlert.findMany({ where: { status: "ACTIVE" }, include: { instrument: true } }),
      allInstruments(),
    ]);
    const involved = new Set<string>([
      ...positions.map((p) => p.symbol),
      ...orders.map((o) => o.symbol),
      ...alerts.map((a) => a.symbol),
    ]);
    for (const s of [...involved]) {
      const i = all.find((x) => x.symbol === s);
      if (i) for (const c of conversionSymbols(i, all)) involved.add(c);
    }
    const list = all.filter((i) => involved.has(i.symbol));
    const quotes =
      list.length > 0
        ? await pricedQuotes(list, {
            priority: [...new Set([...positions.map((p) => p.symbol), ...orders.map((o) => o.symbol)])],
            priorityMaxAgeMs: 10_000,
          })
        : new Map<string, PricedQuote>();
    const now = Date.now();
    const touched = new Set<string>();

    // ---- Open positions: expiry, stop loss, take profit, trailing stop.
    for (const p of positions) {
      res.checked++;
      try {
        const i = p.instrument;
        const q = quotes.get(p.symbol);
        const live = q && q.status === "live" ? q : null;
        const rate = rateFor(i, quotes);
        if (rate === null) continue;
        let state = {
          side: p.side,
          digits: i.digits,
          stopLoss: p.stopLoss ? Number(p.stopLoss) : null,
          takeProfit: p.takeProfit ? Number(p.takeProfit) : null,
          trailingPoints: p.trailingPoints,
          expiresAt: p.expiresAt?.getTime() ?? null,
          lastPrice: p.lastPrice ? Number(p.lastPrice) : null,
        };
        const lastChecked = (p.lastCheckedAt ?? p.openedAt).getTime();
        let outcome: PositionOutcome | null = null;
        let checkedUntil = lastChecked;
        const gap =
          now - lastChecked > CONTINUOUS_MS ||
          (state.expiresAt !== null && now - state.expiresAt > 15_000 && state.expiresAt > lastChecked);

        if (gap) {
          const bars = await getMinuteBarsSince(feedOf(i), lastChecked);
          // History unavailable (provider down or budget spent): wait rather than skip the period,
          // unless the gap is so long that only current prices remain meaningful.
          if (bars === null && now - lastChecked < HISTORY_WAIT_MS) continue;
          if (bars && bars.length > 0) {
            const side = p.side === "BUY" ? "bid" : "ask";
            // Bars starting before the last check were already evaluated (except the one in progress then).
            const relevant = bars.filter((b) => b[0] * 1000 + 60_000 > lastChecked);
            outcome = evaluateBars(state, sideBars(relevant, side, i.spreadPoints, i.digits));
            checkedUntil = relevant.length ? relevant[relevant.length - 1][0] * 1000 : lastChecked;
            if (outcome.kind === "open") state = { ...state, stopLoss: outcome.stopLoss, lastPrice: outcome.lastPrice };
          }
        }
        if ((!outcome || outcome.kind === "open") && live) {
          const continuous = !gap || (outcome !== null && outcome.kind === "open");
          outcome = evaluateLive(state, closeSidePrice(p.side, live), now, continuous);
          checkedUntil = now;
        }
        if (!outcome) continue;

        if (outcome.kind === "close") {
          const r = await settleClose({
            positionId: p.id,
            price: outcome.price,
            rate,
            reason: outcome.reason,
            at: new Date(Math.min(outcome.at, now)),
          });
          if (r) {
            res.closed++;
            touched.add(p.tradingAccountId);
            await notify(p.userId, {
              type: "ACCOUNT",
              title: `${REASON_TEXT[outcome.reason]}: ${p.symbol}`,
              body: `Your simulated ${p.side} ${r.closedLots} ${p.symbol} position closed at ${fmtPrice(r.price, i.digits)}. Result: ${formatUsd(r.profitUsd)} (simulated).`,
              link: "/trading?tab=closed",
            }).catch(() => {});
          }
        } else {
          await db.simPosition.updateMany({
            where: { id: p.id, status: "OPEN" },
            data: {
              stopLoss: outcome.stopLoss,
              lastPrice: outcome.lastPrice ?? undefined,
              lastCheckedAt: new Date(Math.max(lastChecked, checkedUntil)),
            },
          });
        }
      } catch (err) {
        errors.push(`position ${p.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // ---- Pending orders: expiry and triggers.
    for (const o of orders) {
      try {
        const i = o.instrument;
        const q = quotes.get(o.symbol);
        const live = q && q.status === "live" ? q : null;
        const state = { type: o.type, price: Number(o.price), expiresAt: o.expiresAt?.getTime() ?? null };
        const since = o.updatedAt.getTime();
        let outcome = null as ReturnType<typeof evaluateOrderLive> | null;
        let evaluated = false;
        if (now - since > CONTINUOUS_MS) {
          const bars = await getMinuteBarsSince(feedOf(i), since);
          if (bars === null && now - since < HISTORY_WAIT_MS) continue;
          evaluated = bars !== null;
          if (bars && bars.length > 0) {
            const side = orderSide(o.type) === "BUY" ? "ask" : "bid";
            outcome = evaluateOrderBars(
              state,
              sideBars(
                bars.filter((b) => b[0] * 1000 + 60_000 > since),
                side,
                i.spreadPoints,
                i.digits,
              ),
            );
          }
        }
        if ((!outcome || outcome.kind === "wait") && state.expiresAt !== null && now >= state.expiresAt)
          outcome = { kind: "expire", at: state.expiresAt };
        if ((!outcome || outcome.kind === "wait") && live) {
          outcome = evaluateOrderLive(state, openSidePrice(orderSide(o.type), live), now, null);
          evaluated = true;
        }
        if (!outcome || outcome.kind === "wait") {
          // Remember that this period was checked (updatedAt marks the last check).
          if (evaluated) await db.simOrder.updateMany({ where: { id: o.id, status: "PENDING" }, data: { note: null } });
          continue;
        }
        if (outcome.kind === "expire") {
          const r = await db.simOrder.updateMany({
            where: { id: o.id, status: "PENDING" },
            data: { status: "EXPIRED", doneAt: new Date(outcome.at), note: "Expired before reaching its price" },
          });
          if (r.count) res.expiredOrders++;
          continue;
        }
        if (!live) continue; // fills need valid current prices for margin and conversion
        const r = await fillPendingOrder(o.id, outcome.price, new Date(Math.min(outcome.at, now)), quotes);
        if (r === "filled") {
          res.filled++;
          touched.add(o.tradingAccountId);
        }
      } catch (err) {
        errors.push(`order ${o.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // ---- Margin call and stop out (evaluated on live prices).
    const settings = await tradingSettings();
    const accounts = new Set([...positions.map((p) => p.tradingAccountId), ...touched]);
    for (const taId of accounts) {
      try {
        res.stopOuts += await marginCheck(taId, quotes, settings);
      } catch (err) {
        errors.push(`margin ${taId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // ---- Price alerts.
    for (const a of alerts) {
      const q = quotes.get(a.symbol);
      if (!q || q.status !== "live") continue;
      const target = Number(a.price);
      const hit = a.direction === "ABOVE" ? q.bid >= target : q.bid <= target;
      if (!hit) continue;
      const r = await db.tradingAlert.updateMany({
        where: { id: a.id, status: "ACTIVE" },
        data: { status: "TRIGGERED", triggeredAt: new Date(), triggeredPrice: q.bid },
      });
      if (r.count) {
        res.alerts++;
        await notify(a.userId, {
          type: "ACCOUNT",
          title: `Price alert: ${a.symbol}`,
          body: `${a.symbol} is ${a.direction === "ABOVE" ? "at or above" : "at or below"} ${fmtPrice(target, a.instrument.digits)} (bid ${fmtPrice(q.bid, a.instrument.digits)}).`,
          link: `/trading?symbol=${a.symbol}`,
        }).catch(() => {});
      }
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }
  const ms = Date.now() - started;
  await db.systemHeartbeat
    .update({
      where: { key: HEARTBEAT },
      data: {
        lastRunAt: new Date(),
        ...(errors.length === 0
          ? { lastOkAt: new Date(), lastError: null }
          : { lastError: errors.slice(0, 5).join(" | ").slice(0, 1000) }),
        details: { ...res, ms, errors: errors.length },
      },
    })
    .catch(() => {});
  return { ran: true, ...res, errors, ms };
}

/** Margin-call notice and stop out (closes the biggest loser until the margin level recovers). */
async function marginCheck(
  taId: string,
  quotes: Map<string, PricedQuote>,
  settings: Awaited<ReturnType<typeof tradingSettings>>,
): Promise<number> {
  let stopOuts = 0;
  for (let round = 0; round < 20; round++) {
    const ta = await db.tradingAccount.findUnique({ where: { id: taId } });
    if (!ta) return stopOuts;
    const open = await db.simPosition.findMany({
      where: { tradingAccountId: taId, status: "OPEN" },
      include: { instrument: true },
    });
    if (open.length === 0) return stopOuts;
    // Only live prices count for stop out: never close at a stale or missing price.
    const allLive = open.every((p) => quotes.get(p.symbol)?.status === "live");
    const views = valuePositions(open, quotes);
    const m = metricsFrom(Number(await simBalance(db, ta.accountId)), views);
    if (m.marginLevel === null) return stopOuts;
    if (m.marginLevel <= settings.stopOutPct && allLive) {
      const worst = views.filter((v) => v.pnlUsd !== null).sort((a, b) => (a.pnlUsd ?? 0) - (b.pnlUsd ?? 0))[0];
      if (!worst) return stopOuts;
      const p = open.find((x) => x.id === worst.id)!;
      const q = quotes.get(p.symbol)!;
      const rate = rateFor(p.instrument as Instrument, quotes);
      if (rate === null) return stopOuts;
      const r = await settleClose({ positionId: p.id, price: closeSidePrice(p.side, q), rate, reason: "STOP_OUT" });
      if (!r) continue;
      stopOuts++;
      await notify(ta.userId, {
        type: "ACCOUNT",
        title: `Stop out: ${p.symbol}`,
        body: `Your simulated margin level fell to ${m.marginLevel.toFixed(1)}% (stop-out level ${settings.stopOutPct}%), so your ${p.side} ${r.closedLots} ${p.symbol} position was closed at ${fmtPrice(r.price, p.instrument.digits)}. Result: ${formatUsd(r.profitUsd)} (simulated).`,
        link: "/trading?tab=closed",
      }).catch(() => {});
      continue;
    }
    if (m.marginLevel <= settings.marginCallPct) {
      const recent = ta.marginCallAt && Date.now() - ta.marginCallAt.getTime() < 3_600_000;
      if (!recent) {
        await db.tradingAccount.update({ where: { id: taId }, data: { marginCallAt: new Date() } });
        await notify(ta.userId, {
          type: "ACCOUNT",
          title: "Margin call (simulated account)",
          body: `Your simulated margin level is ${m.marginLevel.toFixed(1)}%. Positions are closed automatically at ${settings.stopOutPct}%. Consider closing positions to free margin.`,
          link: "/trading",
        }).catch(() => {});
      }
    }
    return stopOuts;
  }
  return stopOuts;
}

/** Engine liveness for the admin overview. */
export async function engineStatus() {
  const hb = await db.systemHeartbeat.findUnique({ where: { key: HEARTBEAT } });
  const lastRun = hb?.lastRunAt?.getTime() ?? null;
  const healthy = lastRun !== null && Date.now() - lastRun < 5 * 60_000 && !hb?.lastError;
  return {
    lastRunAt: hb?.lastRunAt ?? null,
    lastOkAt: hb?.lastOkAt ?? null,
    lastError: hb?.lastError ?? null,
    details: (hb?.details ?? null) as Record<string, number> | null,
    healthy,
  };
}
