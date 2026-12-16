import "server-only";
import { z } from "zod";
import { db } from "../db";
import { postEntry } from "../ledger";
import { marketDataStatus } from "../market-data";
import { metricsFrom, simBalance, valuePositions } from "./account";
import { engineStatus } from "./processor";
import {
  D,
  TX,
  TradingError,
  allInstruments,
  cents,
  clearInstrumentCache,
  ensureTradingAccount,
  lockAccount,
  pricedQuotes,
  simLedgerAccount,
  simSystem,
  SIM_ASSET,
  SYS,
} from "./core";
import type { TradingAccountStatus } from "@/generated/prisma/client";

/**
 * Trading Management (admin). Staff can see everything and configure the
 * engine, and can credit/debit simulated balances. They can NOT change trade
 * prices or outcomes: positions settle only through the engine at market
 * prices, and manual balance adjustments are separate ADJUSTMENT entries,
 * never disguised as trading profit or loss.
 */

// ---------------------------------------------------------------------------
// Master overview
// ---------------------------------------------------------------------------

export async function tradingOverview() {
  const [
    accounts,
    balances,
    positionsOpen,
    positionsClosed,
    pendingOrders,
    dealAgg,
    recentDeals,
    recentActions,
    engine,
    market,
  ] = await Promise.all([
    db.tradingAccount.count(),
    db.$queryRaw<{ total: number }[]>`
        SELECT COALESCE(sum(la.balance), 0)::float AS total
        FROM ledger_accounts la JOIN accounts a ON a.id = la.account_id
        WHERE a.type = 'SIMULATED' AND la.asset_code = ${SIM_ASSET}`,
    db.simPosition.findMany({ where: { status: "OPEN" }, include: { instrument: true } }),
    db.simPosition.count({ where: { status: "CLOSED" } }),
    db.simOrder.count({ where: { status: "PENDING" } }),
    db.$queryRaw<{ volume: number; profit: number; commission: number; deals: number }[]>`
        SELECT COALESCE(sum(notional_usd) FILTER (WHERE entry = 'IN'), 0)::float AS volume,
               COALESCE(sum(profit_usd), 0)::float AS profit,
               COALESCE(sum(commission_usd), 0)::float AS commission,
               count(*)::int AS deals
        FROM sim_deals`,
    db.simDeal.findMany({
      orderBy: { createdAt: "desc" },
      take: 15,
      include: { user: { select: { id: true, name: true, email: true } }, instrument: { select: { digits: true } } },
    }),
    db.adminAuditLog.findMany({
      where: { action: { startsWith: "trading." } },
      orderBy: { createdAt: "desc" },
      take: 10,
      include: { actor: { select: { name: true } } },
    }),
    engineStatus(),
    marketDataStatus(),
  ]);
  const quotes = positionsOpen.length
    ? await pricedQuotes(
        (await allInstruments()).filter(
          (i) =>
            positionsOpen.some((p) => p.symbol === i.symbol) ||
            ["USDJPY", "USDCHF", "USDCAD", "GBPUSD"].includes(i.symbol),
        ),
      )
    : new Map();
  const views = valuePositions(positionsOpen, quotes);
  const unrealized = Math.round(views.reduce((s, v) => s + (v.pnlUsd ?? 0), 0) * 100) / 100;
  const agg = dealAgg[0];
  return {
    accounts,
    totalBalance: Math.round((balances[0]?.total ?? 0) * 100) / 100,
    openPositions: positionsOpen.length,
    closedPositions: positionsClosed,
    pendingOrders,
    volumeUsd: Math.round(agg.volume * 100) / 100,
    realizedNet: Math.round((agg.profit - agg.commission) * 100) / 100,
    realizedGross: Math.round(agg.profit * 100) / 100,
    commissions: Math.round(agg.commission * 100) / 100,
    unrealized,
    usedMargin: Math.round(views.reduce((s, v) => s + v.marginUsd, 0) * 100) / 100,
    recentDeals,
    recentActions,
    engine,
    market,
  };
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

export async function tradingAccountsPage(opts: { q?: string; page?: number }) {
  const pageSize = 25;
  const page = Math.max(1, opts.page ?? 1);
  const q = opts.q?.trim();
  const where = q
    ? {
        user: {
          OR: [
            { email: { contains: q, mode: "insensitive" as const } },
            { name: { contains: q, mode: "insensitive" as const } },
          ],
        },
      }
    : {};
  const rows = await db.tradingAccount.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: pageSize + 1,
    skip: (page - 1) * pageSize,
    include: {
      user: { select: { id: true, name: true, email: true } },
      positions: { where: { status: "OPEN" }, include: { instrument: true } },
      _count: { select: { orders: { where: { status: "PENDING" } } } },
    },
  });
  const list = rows.slice(0, pageSize);
  const symbols = new Set(list.flatMap((r) => r.positions.map((p) => p.symbol)));
  const all = await allInstruments();
  const quotes = symbols.size
    ? await pricedQuotes(
        all.filter((i) => symbols.has(i.symbol) || ["USDJPY", "USDCHF", "USDCAD", "GBPUSD"].includes(i.symbol)),
      )
    : new Map();
  const ids = list.map((r) => r.id);
  const agg = ids.length
    ? await db.$queryRaw<{ trading_account_id: string; volume: number; net: number }[]>`
        SELECT trading_account_id,
               COALESCE(sum(notional_usd) FILTER (WHERE entry = 'IN'), 0)::float AS volume,
               (COALESCE(sum(profit_usd), 0) - COALESCE(sum(commission_usd), 0))::float AS net
        FROM sim_deals WHERE trading_account_id = ANY(${ids}) GROUP BY 1`
    : [];
  const out = await Promise.all(
    list.map(async (r) => {
      const balance = Number(await simBalance(db, r.accountId));
      const m = metricsFrom(balance, valuePositions(r.positions, quotes));
      const a = agg.find((x) => x.trading_account_id === r.id);
      return {
        id: r.id,
        user: r.user,
        status: r.status,
        createdAt: r.createdAt,
        metrics: m,
        pendingOrders: r._count.orders,
        volumeUsd: a?.volume ?? 0,
        realizedNet: a?.net ?? 0,
      };
    }),
  );
  return { rows: out, hasNext: rows.length > pageSize, page };
}

export async function setTradingStatus(actor: { id: string }, userId: string, status: TradingAccountStatus) {
  const ta = await ensureTradingAccount(userId);
  if (ta.status === status) return ta;
  return db.tradingAccount.update({ where: { id: ta.id }, data: { status } });
}

/**
 * Credit (+) or debit (-) a customer's simulated balance. A debit can't take
 * money that is held as margin (it may not exceed balance - used margin).
 * Returns previous and new balance for the audit trail.
 */
export async function adjustSimBalance(input: {
  actor: { id: string; name: string };
  userId: string;
  /** Signed change (+1000 / -250). */
  amount?: string;
  /** Or: the exact new balance. The difference is worked out under the account lock. */
  setTo?: string;
  reason: string;
  note?: string;
}) {
  const setMode = input.setTo !== undefined;
  const clean = (setMode ? input.setTo! : (input.amount ?? ""))
    .trim()
    .replace(/[,$\s]/g, "")
    .replace(/^\+(?=\d)/, "");
  if (setMode ? !/^\d+(\.\d{1,2})?$/.test(clean) : !/^-?\d+(\.\d{1,2})?$/.test(clean))
    throw new TradingError(
      setMode
        ? "Enter the new balance with up to 2 decimals, e.g. 10000 or 2500.50."
        : "Enter a signed amount with up to 2 decimals, e.g. +1000 or -250.",
    );
  const value = new D(clean);
  if (!setMode && value.isZero()) throw new TradingError("The amount can't be zero.");
  if (value.abs().gt(1_000_000_000)) throw new TradingError("That amount is too large.");
  const reason = input.reason.trim();
  if (reason.length < 5 || reason.length > 500) throw new TradingError("Give a reason (5–500 characters).");
  const note = (input.note ?? "").trim().slice(0, 160);
  const user = await db.user.findUnique({ where: { id: input.userId }, select: { id: true } });
  if (!user) throw new TradingError("Customer not found.", "NOT_FOUND");
  const ta = await ensureTradingAccount(input.userId);

  return db.$transaction(async (tx) => {
    await lockAccount(tx, ta.id);
    const la = await simLedgerAccount(tx, ta.accountId);
    const previous = la.balance;
    const amount = setMode ? value.minus(previous) : value;
    if (amount.isZero()) throw new TradingError(`The balance is already ${previous.toFixed(2)}.`);
    if (amount.isNegative()) {
      const margin = await tx.simPosition.aggregate({
        where: { tradingAccountId: ta.id, status: "OPEN" },
        _sum: { marginUsd: true },
      });
      const held = new D(margin._sum.marginUsd ?? 0);
      const free = previous.minus(held);
      if (amount.abs().gt(free))
        throw new TradingError(
          setMode
            ? `The balance can't go below the ${held.toFixed(2)} held as margin by open positions. Close positions first.`
            : `A debit can be at most the balance not held as margin (${free.toFixed(2)}). Ask the customer to close positions first.`,
          "FUNDS",
        );
    }
    const pool = await simSystem(tx, SYS.adjustments);
    const next = previous.plus(amount);
    const entry = await postEntry(tx, {
      type: "ADJUSTMENT",
      description:
        note ||
        (amount.isNegative() ? "Simulated funds removed by Trade In Orbit" : "Simulated funds added by Trade In Orbit"),
      userId: input.userId,
      reason,
      metadata: {
        simulated: true,
        actorId: input.actor.id,
        adminName: input.actor.name,
        accountId: ta.accountId,
        previousBalance: previous.toFixed(2),
        newBalance: next.toFixed(2),
        customerLabel: amount.isNegative() ? "Simulated debit" : "Simulated credit",
        mode: setMode ? "set_balance" : "adjust",
      },
      postings: [
        { ledgerAccountId: la.id, assetCode: SIM_ASSET, amount },
        { ledgerAccountId: pool.id, assetCode: SIM_ASSET, amount: amount.negated() },
      ],
    });
    return { entryId: entry.id, previous: Number(previous), amount: Number(amount), next: Number(next) };
  }, TX);
}

/** Manual adjustments to a customer's simulated balance (newest first). */
export async function simAdjustments(userId: string, take = 50) {
  const ta = await db.tradingAccount.findUnique({ where: { userId } });
  if (!ta) return [];
  const entries = await db.journalEntry.findMany({
    where: { userId, type: "ADJUSTMENT", postings: { some: { ledgerAccount: { accountId: ta.accountId } } } },
    orderBy: { createdAt: "desc" },
    take,
    include: { postings: { where: { ledgerAccount: { accountId: ta.accountId } } } },
  });
  return entries.map((e) => {
    const meta = (e.metadata ?? {}) as Record<string, unknown>;
    const p = e.postings[0];
    const amount = Number(p?.amount ?? 0);
    const after = Number(p?.balanceAfter ?? 0);
    return {
      id: e.id,
      at: e.createdAt,
      amount,
      previous: Math.round((after - amount) * 100) / 100,
      next: after,
      reason: e.reason ?? "",
      note: e.description,
      admin: typeof meta.adminName === "string" ? meta.adminName : "Unknown staff",
    };
  });
}

// ---------------------------------------------------------------------------
// Instruments
// ---------------------------------------------------------------------------

const dec = z
  .string()
  .trim()
  .regex(/^\d+(\.\d+)?$/, "must be a positive number");

export const instrumentSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    providerSymbol: z.string().trim().min(1).max(40),
    digits: z.coerce.number().int().min(0).max(10),
    contractSize: dec,
    minLots: dec,
    maxLots: dec,
    lotStep: dec,
    spreadPoints: z.coerce.number().int().min(0).max(10_000_000),
    commissionPerLot: dec,
    leverage: z.coerce.number().int().min(1).max(1_000),
    maxQuoteAgeSec: z.coerce.number().int().min(5).max(3_600),
    sortOrder: z.coerce.number().int().min(0).max(10_000),
    enabled: z.boolean(),
    tradingEnabled: z.boolean(),
    delayedFeed: z.boolean(),
  })
  .refine((v) => Number(v.contractSize) > 0 && Number(v.minLots) > 0 && Number(v.lotStep) > 0, {
    message: "Contract size, minimum lots and lot step must be greater than zero.",
  })
  .refine((v) => Number(v.maxLots) >= Number(v.minLots), { message: "Maximum lots must be at least the minimum." });

export async function updateInstrument(symbol: string, data: z.infer<typeof instrumentSchema>) {
  const before = await db.instrument.findUnique({ where: { symbol } });
  if (!before) throw new TradingError("Instrument not found.", "NOT_FOUND");
  const after = await db.instrument.update({
    where: { symbol },
    data: {
      ...data,
      contractSize: new D(data.contractSize),
      minLots: new D(data.minLots),
      maxLots: new D(data.maxLots),
      lotStep: new D(data.lotStep),
      commissionPerLot: cents(new D(data.commissionPerLot)),
    },
  });
  clearInstrumentCache();
  return { before, after };
}
