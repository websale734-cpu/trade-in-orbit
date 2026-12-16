import "server-only";
import { db } from "../db";
import { getSettings } from "../settings";
import { systemLedgerAccount } from "../ledger";
import { getRawQuotes, type FeedRef, type QuoteOptions } from "../market-data";
import { applySpread, usdRate, type InstrumentSpec } from "@/lib/sim/calc";
import { Prisma, type Instrument, type TradingAccount } from "@/generated/prisma/client";

/**
 * Shared building blocks of the SIMULATED trading engine: instruments,
 * platform prices (provider price + spread) and the customer's simulated
 * trading account. Nothing here touches real balances: simulated money is the
 * VUSD asset in the customer's SIMULATED account.
 */

export const SIM_ASSET = "VUSD";
export const SYS = {
  /** Source of admin credits/debits to simulated balances. */
  adjustments: "SIM_ADMIN_ADJUSTMENTS",
  /** Counterparty for simulated profit and loss. */
  dealer: "SIM_DEALER",
  /** Simulated commissions. */
  commissions: "SIM_COMMISSIONS",
} as const;

export const D = Prisma.Decimal;
export type Dec = Prisma.Decimal;
export const TX = { timeout: 20_000, maxWait: 10_000 } as const;

export class TradingError extends Error {
  constructor(
    message: string,
    public code:
      "INVALID" | "NOT_FOUND" | "MARKET" | "FUNDS" | "DISABLED" | "LIMIT" | "DUPLICATE" | "PRICE_CHANGED" = "INVALID",
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Instruments
// ---------------------------------------------------------------------------

let instrumentCache: { at: number; rows: Instrument[] } | null = null;

/** All instruments (cached for 10 s per instance; admin edits clear it). */
export async function allInstruments(): Promise<Instrument[]> {
  if (instrumentCache && Date.now() - instrumentCache.at < 10_000) return instrumentCache.rows;
  const rows = await db.instrument.findMany({ orderBy: [{ sortOrder: "asc" }, { symbol: "asc" }] });
  instrumentCache = { at: Date.now(), rows };
  return rows;
}

export function clearInstrumentCache() {
  instrumentCache = null;
}

export function specOf(i: Instrument): InstrumentSpec {
  return {
    symbol: i.symbol,
    name: i.name,
    category: i.category,
    quoteCurrency: i.quoteCurrency,
    digits: i.digits,
    contractSize: Number(i.contractSize),
    minLots: Number(i.minLots),
    maxLots: Number(i.maxLots),
    lotStep: Number(i.lotStep),
    spreadPoints: i.spreadPoints,
    commissionPerLot: Number(i.commissionPerLot),
    leverage: i.leverage,
    tradingEnabled: i.tradingEnabled,
  };
}

export const feedOf = (i: Instrument): FeedRef => ({
  symbol: i.symbol,
  provider: i.provider,
  providerSymbol: i.providerSymbol,
});

/** Instruments needed to convert this instrument's quote currency to USD (e.g. USDJPY for EURJPY). */
export function conversionSymbols(i: Instrument, all: Instrument[]): string[] {
  const c = i.quoteCurrency.toUpperCase();
  if (c === "USD" || c === "USDT") return [];
  return all.filter((x) => x.symbol === `${c}USD` || x.symbol === `USD${c}`).map((x) => x.symbol);
}

// ---------------------------------------------------------------------------
// Platform quotes
// ---------------------------------------------------------------------------

export type QuoteStatus = "live" | "delayed" | "closed" | "unavailable";

export type PricedQuote = {
  symbol: string;
  bid: number;
  ask: number;
  /** Provider's own price (mid) before the platform spread. */
  mid: number;
  providerTime: number;
  fetchedAt: number;
  changePct: number | null;
  status: QuoteStatus;
  /** New trades can execute at this quote right now. */
  tradable: boolean;
  /** Why it isn't tradable (shown to the customer). */
  reason: string | null;
  source: "BINANCE" | "TWELVE_DATA";
};

export function classify(
  i: Instrument,
  q: { providerTime: number; fetchedAt: number; marketOpen: boolean | null },
  now: number,
) {
  const maxMs = i.maxQuoteAgeSec * 1000;
  if (q.marketOpen === false) return { status: "closed" as const, reason: "The market is closed." };
  if (i.delayedFeed)
    return { status: "delayed" as const, reason: "Prices for this instrument are delayed, so it can't be traded." };
  // The provider time of a 1-minute bar can lag by up to a minute, hence the allowance.
  const providerAge = q.providerTime > 0 ? now - q.providerTime : Infinity;
  if (now - q.fetchedAt > maxMs || providerAge > maxMs + 90_000)
    return {
      status: "delayed" as const,
      reason: "The latest price is too old to trade on. Waiting for a fresh price.",
    };
  return { status: "live" as const, reason: null };
}

/** Platform bid/ask for instruments, from the market-data service. */
export async function pricedQuotes(
  instruments: Instrument[],
  opts: QuoteOptions = {},
): Promise<Map<string, PricedQuote>> {
  const raw = await getRawQuotes(instruments.map(feedOf), opts);
  const now = Date.now();
  const out = new Map<string, PricedQuote>();
  for (const i of instruments) {
    const r = raw.get(i.symbol);
    const q = r?.quote;
    if (!q) {
      out.set(i.symbol, {
        symbol: i.symbol,
        bid: 0,
        ask: 0,
        mid: 0,
        providerTime: 0,
        fetchedAt: 0,
        changePct: null,
        status: "unavailable",
        tradable: false,
        reason: r?.error ? `Market data unavailable (${r.error}).` : "Market data unavailable.",
        source: i.provider,
      });
      continue;
    }
    const { bid, ask } = applySpread(q.bid, q.ask, i.spreadPoints, i.digits);
    const c = classify(i, q, now);
    const closedForTrading = !i.enabled || !i.tradingEnabled;
    out.set(i.symbol, {
      symbol: i.symbol,
      bid,
      ask,
      mid: (q.bid + q.ask) / 2,
      providerTime: q.providerTime,
      fetchedAt: q.fetchedAt,
      changePct: q.changePct,
      status: c.status,
      tradable: c.status === "live" && !closedForTrading,
      reason: closedForTrading ? "Trading in this instrument is currently disabled." : c.reason,
      source: q.source,
    });
  }
  return out;
}

/** Quote -> USD rate for an instrument, from mids in `quotes`. */
export function rateFor(i: Instrument, quotes: Map<string, PricedQuote>): number | null {
  const mids: Record<string, number | undefined> = {};
  for (const [k, q] of quotes) if (q.mid > 0) mids[k] = q.mid;
  return usdRate(i.quoteCurrency, mids);
}

/** Quotes for `symbols` plus whatever is needed to convert them to USD. */
export async function quotesWithConversion(symbols: string[], opts: QuoteOptions = {}) {
  const all = await allInstruments();
  const wanted = new Set(symbols);
  for (const s of symbols) {
    const i = all.find((x) => x.symbol === s);
    if (i) for (const c of conversionSymbols(i, all)) wanted.add(c);
  }
  const list = all.filter((i) => wanted.has(i.symbol));
  return { instruments: all, quotes: await pricedQuotes(list, opts) };
}

// ---------------------------------------------------------------------------
// Simulated trading accounts
// ---------------------------------------------------------------------------

/** The customer's simulated trading account, created on first use (one per customer). */
export async function ensureTradingAccount(userId: string): Promise<TradingAccount> {
  const existing = await db.tradingAccount.findUnique({ where: { userId } });
  if (existing) return existing;
  try {
    return await db.$transaction(async (tx) => {
      // Account names are unique per customer; keep the conventional name when it's free.
      const taken = await tx.account.findFirst({ where: { userId, name: "Simulated trading" } });
      const account = await tx.account.create({
        data: {
          userId,
          name: taken ? `Simulated trading ${Date.now().toString(36)}` : "Simulated trading",
          type: "SIMULATED",
        },
      });
      await tx.ledgerAccount.create({ data: { accountId: account.id, assetCode: SIM_ASSET } });
      return tx.tradingAccount.create({ data: { userId, accountId: account.id } });
    }, TX);
  } catch (err) {
    // Two first requests at once: the other one created it.
    const again = await db.tradingAccount.findUnique({ where: { userId } });
    if (again) return again;
    throw err;
  }
}

export async function simLedgerAccount(tx: Prisma.TransactionClient, accountId: string) {
  return tx.ledgerAccount.upsert({
    where: { accountId_assetCode: { accountId, assetCode: SIM_ASSET } },
    update: {},
    create: { accountId, assetCode: SIM_ASSET },
  });
}

export async function simSystem(tx: Prisma.TransactionClient, code: (typeof SYS)[keyof typeof SYS]) {
  return systemLedgerAccount(tx, code, SIM_ASSET, true);
}

/** Serialise every balance-changing operation on one trading account. */
export async function lockAccount(tx: Prisma.TransactionClient, tradingAccountId: string) {
  await tx.$queryRaw`SELECT id FROM trading_accounts WHERE id = ${tradingAccountId} FOR UPDATE`;
}

export async function tradingSettings() {
  return (await getSettings()).trading;
}

/** Cents, rounded half up. Simulated balances are kept to the cent. */
export const cents = (x: Dec) => x.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
