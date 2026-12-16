import "server-only";
import { db } from "../db";
import { postEntry } from "../ledger";
import { notify } from "../notify/notifications";
import {
  closeSidePrice,
  durationLabel,
  lotsError,
  openSidePrice,
  orderSide,
  pendingPriceError,
  pointOf,
  stopsError,
  type Side,
} from "@/lib/sim/calc";
import { metricsFrom, simBalance, valuePositions } from "./account";
import {
  cents,
  D,
  TX,
  TradingError,
  allInstruments,
  ensureTradingAccount,
  lockAccount,
  quotesWithConversion,
  rateFor,
  simLedgerAccount,
  simSystem,
  SIM_ASSET,
  SYS,
  tradingSettings,
  type Dec,
  type PricedQuote,
} from "./core";
import {
  Prisma,
  type CloseReason,
  type Instrument,
  type SimOrderType,
  type TradingAccount,
} from "@/generated/prisma/client";

/**
 * Simulated order execution. Every operation:
 *   - re-validates everything on the server (never trusts browser prices),
 *   - executes only at a fresh platform quote (stale/closed/unavailable -> refused),
 *   - runs in one database transaction holding a lock on the trading account,
 *   - is idempotent (a double-submitted form can't open two positions),
 *   - settles money only through balanced journal entries on simulated ledger
 *     accounts (VUSD), never touching real balances.
 */

const n = (d: Dec | null | undefined) => (d === null || d === undefined ? null : Number(d));
const usd = (x: number) =>
  `${x < 0 ? "-" : ""}$${Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const fmtPrice = (x: number | Dec, digits: number) => Number(x).toFixed(digits);

function isUnique(err: unknown, field?: string) {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === "P2002" &&
    (!field || JSON.stringify(err.meta ?? {}).includes(field))
  );
}

/** Stop loss / take profit / trailing input, parsed and rounded to the instrument's digits. */
export type StopsInput = { stopLoss?: number | null; takeProfit?: number | null; trailingPoints?: number | null };

function cleanStops(i: Instrument, s: StopsInput) {
  const r = (x: number | null | undefined) =>
    x === null || x === undefined || Number.isNaN(x) ? null : Number(x.toFixed(i.digits));
  const trailing = s.trailingPoints === null || s.trailingPoints === undefined ? null : Math.round(s.trailingPoints);
  if (trailing !== null && (trailing < 1 || trailing > 10_000_000))
    throw new TradingError("Enter a trailing distance in points.");
  return { stopLoss: r(s.stopLoss), takeProfit: r(s.takeProfit), trailingPoints: trailing };
}

async function tradableContext(userId: string, symbol: string, mode: "open" | "close") {
  const settings = await tradingSettings();
  const ta = await ensureTradingAccount(userId);
  if (ta.status === "DISABLED") throw new TradingError("Trading is disabled on your simulated account.", "DISABLED");
  if (mode === "open") {
    if (!settings.enabled)
      throw new TradingError("New trades are paused right now. You can still close positions.", "DISABLED");
    if (ta.status === "CLOSE_ONLY")
      throw new TradingError(
        "Your simulated account is in close-only mode: you can close positions but not open new ones.",
        "DISABLED",
      );
  }
  const instrument = (await allInstruments()).find((x) => x.symbol === symbol);
  if (!instrument || !instrument.enabled) throw new TradingError("Unknown instrument.", "NOT_FOUND");
  if (mode === "open" && !instrument.tradingEnabled)
    throw new TradingError(`Trading in ${symbol} is currently disabled.`, "DISABLED");
  return { settings, ta, instrument };
}

/** A fresh, tradable quote for an execution (forces a refresh when the cached one is older than 5 s). */
async function executionQuote(instrument: Instrument, mode: "open" | "close") {
  const { quotes } = await quotesWithConversion([instrument.symbol], {
    priority: [instrument.symbol],
    priorityMaxAgeMs: 5_000,
  });
  const q = quotes.get(instrument.symbol)!;
  const ok = mode === "open" ? q.tradable : q.status === "live";
  if (!ok) throw new TradingError(q.reason ?? "No valid price right now. Please try again shortly.", "MARKET");
  const rate = rateFor(instrument, quotes);
  if (rate === null) throw new TradingError("Can't convert this instrument's currency to USD right now.", "MARKET");
  return { q, rate, quotes };
}

/** Margin, notional and commission for opening `lots` at `price`. */
function costs(i: Instrument, lots: Dec, price: Dec, rate: number) {
  const notional = lots.mul(i.contractSize).mul(price).mul(rate);
  return {
    notional: cents(notional),
    margin: cents(notional.div(i.leverage)),
    commission: cents(lots.mul(i.commissionPerLot)),
  };
}

/** Free-margin check inside the locked transaction. */
async function assertFunds(
  tx: Prisma.TransactionClient,
  ta: TradingAccount,
  need: { margin: Dec; commission: Dec },
  quotes: Map<string, PricedQuote>,
) {
  const [balance, open] = await Promise.all([
    simBalance(tx, ta.accountId),
    tx.simPosition.findMany({ where: { tradingAccountId: ta.id, status: "OPEN" }, include: { instrument: true } }),
  ]);
  // Positions without a fresh price in `quotes` are valued at their last checked price.
  const m = metricsFrom(Number(balance), valuePositions(open, quotes));
  if (balance.lt(need.commission))
    throw new TradingError(
      `Insufficient simulated balance for the ${usd(Number(need.commission))} commission.`,
      "FUNDS",
    );
  const required = need.margin.plus(need.commission);
  if (new D(m.freeMargin).lt(required))
    throw new TradingError(
      `Insufficient simulated funds: this trade needs ${usd(Number(required))} of free margin and you have ${usd(m.freeMargin)}.`,
      "FUNDS",
    );
  return { balance, open };
}

/** Record a position opening: commission entry, position row and IN deal. */
async function openInTx(
  tx: Prisma.TransactionClient,
  args: {
    ta: TradingAccount;
    i: Instrument;
    side: Side;
    lots: Dec;
    price: Dec;
    rate: number;
    stops: { stopLoss: number | null; takeProfit: number | null; trailingPoints: number | null };
    expiresAt: Date | null;
    idempotencyKey: string;
    orderId?: string;
    lastPrice: number;
    at: Date;
  },
) {
  const { ta, i } = args;
  const c = costs(i, args.lots, args.price, args.rate);
  let entryId: string | null = null;
  if (c.commission.gt(0)) {
    const user = await simLedgerAccount(tx, ta.accountId);
    const sys = await simSystem(tx, SYS.commissions);
    const entry = await postEntry(tx, {
      type: "SIM_TRADE",
      description: `Simulated commission: ${args.side} ${args.lots} ${i.symbol}`,
      userId: ta.userId,
      idempotencyKey: `sim-open:${args.idempotencyKey}`,
      metadata: { simulated: true, kind: "commission", symbol: i.symbol },
      postings: [
        { ledgerAccountId: user.id, assetCode: SIM_ASSET, amount: c.commission.negated() },
        { ledgerAccountId: sys.id, assetCode: SIM_ASSET, amount: c.commission },
      ],
    });
    entryId = entry.id;
  }
  const position = await tx.simPosition.create({
    data: {
      userId: ta.userId,
      tradingAccountId: ta.id,
      symbol: i.symbol,
      side: args.side,
      lots: args.lots,
      initialLots: args.lots,
      contractSize: i.contractSize,
      openPrice: args.price,
      marginUsd: c.margin,
      commissionUsd: c.commission,
      stopLoss: args.stops.stopLoss,
      takeProfit: args.stops.takeProfit,
      trailingPoints: args.stops.trailingPoints,
      expiresAt: args.expiresAt,
      lastPrice: args.lastPrice,
      lastCheckedAt: args.at,
      orderId: args.orderId ?? null,
      idempotencyKey: args.orderId ? null : args.idempotencyKey,
      openedAt: args.at,
    },
  });
  await tx.simDeal.create({
    data: {
      userId: ta.userId,
      tradingAccountId: ta.id,
      positionId: position.id,
      orderId: args.orderId ?? null,
      symbol: i.symbol,
      side: args.side,
      entry: "IN",
      lots: args.lots,
      price: args.price,
      rateUsd: args.rate,
      notionalUsd: c.notional,
      commissionUsd: c.commission,
      entryId,
      createdAt: args.at,
    },
  });
  return { position, costs: c };
}

function checkDuration(settings: Awaited<ReturnType<typeof tradingSettings>>, durationSec: number | null) {
  if (durationSec === null) {
    if (!settings.allowNoExpiry) throw new TradingError("Choose a trade duration.");
  } else if (!settings.durations.includes(durationSec)) {
    throw new TradingError("That trade duration isn't available.");
  }
}

function checkLimits(settings: Awaited<ReturnType<typeof tradingSettings>>, notional: Dec) {
  if (notional.lt(settings.minTradeUsd))
    throw new TradingError(`The minimum trade size is ${usd(settings.minTradeUsd)} (notional value).`, "LIMIT");
  if (notional.gt(settings.maxTradeUsd))
    throw new TradingError(`The maximum trade size is ${usd(settings.maxTradeUsd)} (notional value).`, "LIMIT");
}

// ---------------------------------------------------------------------------
// Market execution
// ---------------------------------------------------------------------------

export type OpenInput = {
  userId: string;
  symbol: string;
  side: Side;
  lots: number;
  durationSec: number | null;
  idempotencyKey: string;
  /** The price the customer saw; the trade is refused if the market moved more than 0.5% against it. */
  expectedPrice?: number;
} & StopsInput;

export async function openPosition(input: OpenInput) {
  if (!/^[\w-]{8,100}$/.test(input.idempotencyKey)) throw new TradingError("Invalid request.");
  // A retry of a request that already went through returns the original position.
  const prior = await db.simPosition.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (prior) {
    if (prior.userId !== input.userId) throw new TradingError("Invalid request.");
    return { position: prior, duplicate: true };
  }

  const { settings, ta, instrument: i } = await tradableContext(input.userId, input.symbol, "open");
  const lotsErr = lotsError(input.lots, {
    minLots: Number(i.minLots),
    maxLots: Number(i.maxLots),
    lotStep: Number(i.lotStep),
  });
  if (lotsErr) throw new TradingError(lotsErr);
  checkDuration(settings, input.durationSec);
  const stops = cleanStops(i, input);
  if (stops.trailingPoints !== null && !settings.trailingStops)
    throw new TradingError("Trailing stops are not available.");

  const { q, rate, quotes } = await executionQuote(i, "open");
  const price = openSidePrice(input.side, q);
  const ref = closeSidePrice(input.side, q);
  const stopErr = stopsError(input.side, ref, stops.stopLoss, stops.takeProfit);
  if (stopErr) throw new TradingError(stopErr);
  if (input.expectedPrice && input.expectedPrice > 0) {
    const worse =
      input.side === "BUY"
        ? (price - input.expectedPrice) / input.expectedPrice
        : (input.expectedPrice - price) / input.expectedPrice;
    if (worse > 0.005)
      throw new TradingError(
        `The price moved to ${fmtPrice(price, i.digits)} while you were confirming. Review it and try again.`,
        "PRICE_CHANGED",
      );
  }
  // Trailing stop with no explicit stop loss starts one distance away from the current price.
  if (stops.trailingPoints !== null && stops.stopLoss === null) {
    const dist = stops.trailingPoints * pointOf(i.digits);
    stops.stopLoss = Number((input.side === "BUY" ? ref - dist : ref + dist).toFixed(i.digits));
    if (!(stops.stopLoss > 0)) throw new TradingError("That trailing distance is larger than the price.");
  }

  const lots = new D(input.lots);
  const priceD = new D(price);
  const c = costs(i, lots, priceD, rate);
  checkLimits(settings, c.notional);

  const now = new Date();
  try {
    const { position } = await db.$transaction(async (tx) => {
      await lockAccount(tx, ta.id);
      // Counted under the lock so simultaneous requests can't exceed the limit.
      const openCount = await tx.simPosition.count({ where: { tradingAccountId: ta.id, status: "OPEN" } });
      if (openCount >= settings.maxOpenPositions)
        throw new TradingError(`You can have at most ${settings.maxOpenPositions} open positions.`, "LIMIT");
      await assertFunds(tx, ta, c, quotes);
      return openInTx(tx, {
        ta,
        i,
        side: input.side,
        lots,
        price: priceD,
        rate,
        stops,
        expiresAt: input.durationSec ? new Date(now.getTime() + input.durationSec * 1000) : null,
        idempotencyKey: input.idempotencyKey,
        lastPrice: ref,
        at: now,
      });
    }, TX);
    return { position, duplicate: false };
  } catch (err) {
    if (isUnique(err, "idempotency_key")) {
      const again = await db.simPosition.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (again) return { position: again, duplicate: true };
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Closing (full or partial)
// ---------------------------------------------------------------------------

export type CloseResult = {
  closedLots: number;
  price: number;
  profitUsd: number;
  remainingLots: number;
  capped: boolean;
};

/**
 * Settle a close at a given price inside its own transaction. Used for manual
 * closes and by the background processor (SL/TP/expiry/stop-out).
 * Negative balance protection: a loss larger than the balance settles at the
 * balance (the simulated account never goes below zero); the full figure is
 * kept on the deal's journal entry.
 */
export async function settleClose(args: {
  positionId: string;
  lots?: Dec;
  price: number;
  rate: number;
  reason: CloseReason;
  at?: Date;
  expectOwner?: string;
}): Promise<CloseResult | null> {
  const at = args.at ?? new Date();
  return db.$transaction(async (tx) => {
    const pos = await tx.simPosition.findUnique({ where: { id: args.positionId }, include: { instrument: true } });
    if (!pos) throw new TradingError("Position not found.", "NOT_FOUND");
    if (args.expectOwner && pos.userId !== args.expectOwner) throw new TradingError("Position not found.", "NOT_FOUND");
    await lockAccount(tx, pos.tradingAccountId);
    // Re-read under the lock: another close may have just happened.
    const live = await tx.simPosition.findUnique({ where: { id: pos.id } });
    if (!live || live.status !== "OPEN") return null;
    const closeLots = args.lots && args.lots.lt(live.lots) ? args.lots : live.lots;
    const remaining = live.lots.minus(closeLots);
    const price = new D(args.price.toFixed(pos.instrument.digits));
    const dirn = live.side === "BUY" ? 1 : -1;
    const raw = price.minus(live.openPrice).mul(dirn).mul(closeLots).mul(live.contractSize).mul(args.rate);
    const profit = cents(raw);

    const ta = await tx.tradingAccount.findUniqueOrThrow({ where: { id: live.tradingAccountId } });
    const userLa = await simLedgerAccount(tx, ta.accountId);
    let settled = profit;
    if (profit.isNegative() && profit.abs().gt(userLa.balance)) settled = userLa.balance.negated();
    const capped = !settled.eq(profit);

    const dealId = `${live.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    let entryId: string | null = null;
    if (!settled.isZero()) {
      const dealer = await simSystem(tx, SYS.dealer);
      const entry = await postEntry(tx, {
        type: "SIM_TRADE",
        description: `Simulated ${settled.isNegative() ? "loss" : "profit"}: close ${closeLots} ${live.symbol} (${args.reason.toLowerCase().replace("_", " ")})`,
        userId: live.userId,
        idempotencyKey: `sim-close:${dealId}`,
        metadata: {
          simulated: true,
          kind: "pnl",
          positionId: live.id,
          symbol: live.symbol,
          reason: args.reason,
          ...(capped ? { uncappedProfit: profit.toString(), note: "Negative balance protection applied" } : {}),
        },
        postings: [
          { ledgerAccountId: userLa.id, assetCode: SIM_ASSET, amount: settled },
          { ledgerAccountId: dealer.id, assetCode: SIM_ASSET, amount: settled.negated() },
        ],
      });
      entryId = entry.id;
    }
    const released = remaining.isZero() ? live.marginUsd : cents(live.marginUsd.mul(closeLots).div(live.lots));
    await tx.simDeal.create({
      data: {
        userId: live.userId,
        tradingAccountId: live.tradingAccountId,
        positionId: live.id,
        symbol: live.symbol,
        side: live.side === "BUY" ? "SELL" : "BUY",
        entry: "OUT",
        lots: closeLots,
        price,
        rateUsd: args.rate,
        notionalUsd: cents(closeLots.mul(live.contractSize).mul(price).mul(args.rate)),
        profitUsd: settled,
        reason: args.reason,
        entryId,
        createdAt: at,
      },
    });
    await tx.simPosition.update({
      where: { id: live.id },
      data: remaining.isZero()
        ? {
            lots: 0,
            marginUsd: 0,
            status: "CLOSED",
            closedAt: at,
            closePrice: price,
            closeReason: args.reason,
            realizedPnl: live.realizedPnl.plus(settled),
            lastPrice: price,
            lastCheckedAt: at,
          }
        : {
            lots: remaining,
            marginUsd: live.marginUsd.minus(released),
            realizedPnl: live.realizedPnl.plus(settled),
          },
    });
    return {
      closedLots: Number(closeLots),
      price: Number(price),
      profitUsd: Number(settled),
      remainingLots: Number(remaining),
      capped,
    };
  }, TX);
}

export async function closePosition(input: { userId: string; positionId: string; lots?: number }) {
  const pos = await db.simPosition.findFirst({
    where: { id: input.positionId, userId: input.userId },
    include: { instrument: true },
  });
  if (!pos) throw new TradingError("Position not found.", "NOT_FOUND");
  if (pos.status !== "OPEN") throw new TradingError("This position is already closed.");
  const { settings } = await tradableContext(input.userId, pos.symbol, "close");
  let lots: Dec | undefined;
  if (input.lots !== undefined && input.lots < Number(pos.lots)) {
    if (!settings.partialClose) throw new TradingError("Partial closing is not available.");
    const i = pos.instrument;
    const spec = { minLots: Number(i.minLots), maxLots: Number(pos.lots), lotStep: Number(i.lotStep) };
    const err = lotsError(input.lots, spec);
    if (err) throw new TradingError(err);
    const left = Number(pos.lots) - input.lots;
    if (left > 0 && left < Number(i.minLots) - 1e-12)
      throw new TradingError(
        `The remaining volume would be below the minimum of ${i.minLots} lots. Close the whole position instead.`,
      );
    lots = new D(input.lots);
  }
  const { q, rate } = await executionQuote(pos.instrument, "close");
  const result = await settleClose({
    positionId: pos.id,
    lots,
    price: closeSidePrice(pos.side, q),
    rate,
    reason: "MANUAL",
    expectOwner: input.userId,
  });
  if (!result) throw new TradingError("This position is already closed.");
  return result;
}

/**
 * An administrator closes a customer's position (Admin -> Trading accounts).
 * Same rules as a customer close: only at the current live market price, never
 * at a price staff choose. Recorded with reason ADMIN so the customer sees it
 * was closed by Trade In Orbit.
 */
export async function adminClosePosition(positionId: string, closeLots?: number) {
  const pos = await db.simPosition.findUnique({ where: { id: positionId }, include: { instrument: true } });
  if (!pos) throw new TradingError("Position not found.", "NOT_FOUND");
  if (pos.status !== "OPEN") throw new TradingError("This position is already closed.");
  let lots: Dec | undefined;
  if (closeLots !== undefined && closeLots < Number(pos.lots)) {
    const i = pos.instrument;
    const err = lotsError(closeLots, {
      minLots: Number(i.minLots),
      maxLots: Number(pos.lots),
      lotStep: Number(i.lotStep),
    });
    if (err) throw new TradingError(err);
    const left = Number(pos.lots) - closeLots;
    if (left > 0 && left < Number(i.minLots) - 1e-12)
      throw new TradingError(
        `The remaining volume would be below the minimum of ${i.minLots} lots. Close the whole position instead.`,
      );
    lots = new D(closeLots);
  }
  const { q, rate } = await executionQuote(pos.instrument, "close");
  const result = await settleClose({
    positionId: pos.id,
    lots,
    price: closeSidePrice(pos.side, q),
    rate,
    reason: "ADMIN",
  });
  if (!result) throw new TradingError("This position is already closed.");
  return { ...result, userId: pos.userId, symbol: pos.symbol, side: pos.side, digits: pos.instrument.digits };
}

export async function modifyPosition(input: { userId: string; positionId: string } & StopsInput) {
  const pos = await db.simPosition.findFirst({
    where: { id: input.positionId, userId: input.userId, status: "OPEN" },
    include: { instrument: true },
  });
  if (!pos) throw new TradingError("Position not found.", "NOT_FOUND");
  const { settings } = await tradableContext(input.userId, pos.symbol, "close");
  const stops = cleanStops(pos.instrument, input);
  if (stops.trailingPoints !== null && !settings.trailingStops)
    throw new TradingError("Trailing stops are not available.");
  const { q } = await executionQuote(pos.instrument, "close");
  const ref = closeSidePrice(pos.side, q);
  if (stops.trailingPoints !== null && stops.stopLoss === null) {
    const dist = stops.trailingPoints * pointOf(pos.instrument.digits);
    stops.stopLoss = Number((pos.side === "BUY" ? ref - dist : ref + dist).toFixed(pos.instrument.digits));
  }
  const err = stopsError(pos.side, ref, stops.stopLoss, stops.takeProfit);
  if (err) throw new TradingError(err);
  const updated = await db.simPosition.updateMany({
    where: { id: pos.id, status: "OPEN" },
    data: { stopLoss: stops.stopLoss, takeProfit: stops.takeProfit, trailingPoints: stops.trailingPoints },
  });
  if (updated.count === 0) throw new TradingError("This position is already closed.");
  return stops;
}

// ---------------------------------------------------------------------------
// Pending orders
// ---------------------------------------------------------------------------

export type PendingInput = {
  userId: string;
  symbol: string;
  type: SimOrderType;
  lots: number;
  price: number;
  durationSec: number | null;
  /** Order validity in seconds (null = good till cancelled). */
  validForSec: number | null;
  idempotencyKey: string;
} & StopsInput;

export async function placePendingOrder(input: PendingInput) {
  if (!/^[\w-]{8,100}$/.test(input.idempotencyKey)) throw new TradingError("Invalid request.");
  const prior = await db.simOrder.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (prior) {
    if (prior.userId !== input.userId) throw new TradingError("Invalid request.");
    return { order: prior, duplicate: true };
  }
  const { settings, ta, instrument: i } = await tradableContext(input.userId, input.symbol, "open");
  if (!settings.pendingOrders) throw new TradingError("Pending orders are not available.");
  const lotsErr = lotsError(input.lots, {
    minLots: Number(i.minLots),
    maxLots: Number(i.maxLots),
    lotStep: Number(i.lotStep),
  });
  if (lotsErr) throw new TradingError(lotsErr);
  checkDuration(settings, input.durationSec);
  if (input.validForSec !== null && (input.validForSec < 60 || input.validForSec > 90 * 86_400))
    throw new TradingError("Choose how long the order stays valid.");
  const stops = cleanStops(i, input);
  if (stops.trailingPoints !== null && !settings.trailingStops)
    throw new TradingError("Trailing stops are not available.");
  const price = Number(input.price.toFixed(i.digits));
  const { q, rate } = await executionQuote(i, "open");
  const perr = pendingPriceError(input.type, price, q);
  if (perr) throw new TradingError(perr);
  const side = orderSide(input.type);
  const serr = stopsError(side, price, stops.stopLoss, stops.takeProfit);
  if (serr) throw new TradingError(serr);
  checkLimits(settings, costs(i, new D(input.lots), new D(price), rate).notional);
  try {
    const order = await db.$transaction(async (tx) => {
      // Counted under the account lock so simultaneous requests can't exceed the limit.
      await lockAccount(tx, ta.id);
      const pending = await tx.simOrder.count({ where: { tradingAccountId: ta.id, status: "PENDING" } });
      if (pending >= settings.maxPendingOrders)
        throw new TradingError(`You can have at most ${settings.maxPendingOrders} pending orders.`, "LIMIT");
      return tx.simOrder.create({
        data: {
          userId: input.userId,
          tradingAccountId: ta.id,
          symbol: i.symbol,
          type: input.type,
          lots: input.lots,
          price,
          stopLoss: stops.stopLoss,
          takeProfit: stops.takeProfit,
          trailingPoints: stops.trailingPoints,
          durationSec: input.durationSec,
          expiresAt: input.validForSec ? new Date(Date.now() + input.validForSec * 1000) : null,
          idempotencyKey: input.idempotencyKey,
        },
      });
    }, TX);
    return { order, duplicate: false };
  } catch (err) {
    if (isUnique(err, "idempotency_key")) {
      const again = await db.simOrder.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (again) return { order: again, duplicate: true };
    }
    throw err;
  }
}

export async function cancelOrder(userId: string, orderId: string) {
  const ta = await ensureTradingAccount(userId);
  if (ta.status === "DISABLED") throw new TradingError("Trading is disabled on your simulated account.", "DISABLED");
  const res = await db.simOrder.updateMany({
    where: { id: orderId, userId, status: "PENDING" },
    data: { status: "CANCELLED", doneAt: new Date(), note: "Cancelled by you" },
  });
  if (res.count === 0) throw new TradingError("This order is no longer pending.", "NOT_FOUND");
}

/**
 * Fill a triggered pending order (background processor). Insufficient free
 * margin at that moment rejects the order instead of over-leveraging.
 */
export async function fillPendingOrder(
  orderId: string,
  price: number,
  at: Date,
  quotes: Map<string, PricedQuote>,
): Promise<"filled" | "rejected" | "skipped"> {
  const order = await db.simOrder.findUnique({
    where: { id: orderId },
    include: { instrument: true, tradingAccount: true },
  });
  if (!order || order.status !== "PENDING") return "skipped";
  const i = order.instrument;
  const rate = rateFor(i, quotes);
  if (rate === null) return "skipped";
  const side = orderSide(order.type);
  const priceD = new D(price.toFixed(i.digits));
  const c = costs(i, order.lots, priceD, rate);
  const q = quotes.get(i.symbol);
  try {
    await db.$transaction(async (tx) => {
      await lockAccount(tx, order.tradingAccountId);
      // Row lock: a customer's cancel either happened before this (we see it) or
      // waits for this fill and then finds the order no longer pending.
      const [fresh] = await tx.$queryRaw<{ status: string }[]>`
        SELECT status::text AS status FROM sim_orders WHERE id = ${order.id} FOR UPDATE`;
      if (!fresh || fresh.status !== "PENDING") throw new TradingError("gone", "DUPLICATE");
      await assertFunds(tx, order.tradingAccount, c, quotes);
      const { position } = await openInTx(tx, {
        ta: order.tradingAccount,
        i,
        side,
        lots: order.lots,
        price: priceD,
        rate,
        stops: { stopLoss: n(order.stopLoss), takeProfit: n(order.takeProfit), trailingPoints: order.trailingPoints },
        expiresAt: order.durationSec ? new Date(at.getTime() + order.durationSec * 1000) : null,
        idempotencyKey: `order-${order.id}`,
        orderId: order.id,
        lastPrice: q ? closeSidePrice(side, q) : price,
        at,
      });
      await tx.simOrder.update({
        where: { id: order.id },
        data: { status: "FILLED", fillPrice: priceD, doneAt: at, note: `Opened position ${position.id}` },
      });
    }, TX);
  } catch (err) {
    if (err instanceof TradingError && err.code === "DUPLICATE") return "skipped";
    if (err instanceof TradingError && err.code === "FUNDS") {
      await db.simOrder.updateMany({
        where: { id: order.id, status: "PENDING" },
        data: { status: "REJECTED", doneAt: at, note: err.message },
      });
      await notify(order.userId, {
        type: "ACCOUNT",
        title: `Order rejected: ${order.symbol}`,
        body: `Your simulated ${order.type.replace("_", " ").toLowerCase()} order for ${order.lots} ${order.symbol} reached its price but was rejected: ${err.message}`,
        link: "/trading?tab=orders",
      }).catch(() => {});
      return "rejected";
    }
    throw err;
  }
  await notify(order.userId, {
    type: "ACCOUNT",
    title: `Order filled: ${order.symbol}`,
    body: `Your simulated ${order.type.replace("_", " ").toLowerCase()} order filled: ${side} ${order.lots} ${order.symbol} at ${fmtPrice(priceD, i.digits)}${order.durationSec ? ` for ${durationLabel(order.durationSec)}` : ""}.`,
    link: "/trading?tab=positions",
  }).catch(() => {});
  return "filled";
}

export { usd as formatUsd };
