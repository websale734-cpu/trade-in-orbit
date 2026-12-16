import "server-only";
import { db } from "../db";
import type { Prisma } from "@/generated/prisma/client";
import { binanceBars, binancePing, binanceQuotes } from "./binance";
import { twelveDataBars, twelveDataConfigured, twelveDataQuotes } from "./twelvedata";
import { claimRefresh, takeTwelveDataCredits, twelveDataUsage } from "./budget";
import {
  TIMEFRAME_SECONDS,
  type Bar,
  type CandleTimeframe,
  type FeedRef,
  type QuoteResult,
  type RawQuote,
} from "./types";

export * from "./types";

/**
 * Market data service: the single entry point for provider prices.
 *
 * - Binance (crypto) is free and real-time: fetched on demand.
 * - Twelve Data (forex, metals, stocks, indices) is metered: results are kept
 *   in the shared market_cache table and refreshed within the plan's credit
 *   budget, most important symbols first. When the budget is spent, callers
 *   get the cached quote with its true timestamp (never a made-up price), and
 *   the trading engine refuses to trade on it once it's too old.
 */

const quoteKey = (symbol: string) => `q:${symbol}`;
const barsKey = (symbol: string, tf: CandleTimeframe) => `c:${symbol}:${tf}`;

type CachedQuote = { quote: RawQuote | null; error: string | null };

async function readCache<T>(keys: string[]) {
  if (keys.length === 0) return new Map<string, { data: T; fetchedAt: Date; error: string | null }>();
  const rows = await db.marketCache.findMany({ where: { key: { in: keys } } });
  return new Map(rows.map((r) => [r.key, { data: r.data as T, fetchedAt: r.fetchedAt, error: r.error }]));
}

async function writeCache(key: string, data: Prisma.InputJsonValue, error: string | null, keepDataOnError = true) {
  const now = new Date();
  if (error && keepDataOnError) {
    // Keep the last good data; just record the failure.
    const updated = await db.marketCache.updateMany({ where: { key }, data: { error } });
    if (updated.count > 0) return;
  }
  await db.marketCache.upsert({
    where: { key },
    create: { key, data, fetchedAt: now, error },
    update: { data, fetchedAt: now, error },
  });
}

export type QuoteOptions = {
  /** Symbols that matter most right now (open chart, open positions, an execution). */
  priority?: string[];
  /** Refresh priority symbols older than this (ms). */
  priorityMaxAgeMs?: number;
  /** Refresh other symbols older than this (ms). */
  maxAgeMs?: number;
};

/** Latest raw provider quotes for the given feeds. */
export async function getRawQuotes(feeds: FeedRef[], opts: QuoteOptions = {}): Promise<Map<string, QuoteResult>> {
  const out = new Map<string, QuoteResult>();
  const binance = feeds.filter((f) => f.provider === "BINANCE");
  const td = feeds.filter((f) => f.provider === "TWELVE_DATA");

  const [b] = await Promise.all([binanceQuotes(binance), td.length ? fillTwelveData(td, opts, out) : null]);
  for (const [k, v] of b) out.set(k, v);
  return out;
}

async function fillTwelveData(feeds: FeedRef[], opts: QuoteOptions, out: Map<string, QuoteResult>) {
  const cached = await readCache<CachedQuote>(feeds.map((f) => quoteKey(f.symbol)));
  const now = Date.now();
  const priority = new Set(opts.priority ?? []);
  const ageOf = (f: FeedRef) => {
    const c = cached.get(quoteKey(f.symbol));
    return c ? now - c.fetchedAt.getTime() : Infinity;
  };
  const due = feeds
    .filter((f) => ageOf(f) > (priority.has(f.symbol) ? (opts.priorityMaxAgeMs ?? 10_000) : (opts.maxAgeMs ?? 30_000)))
    .sort((a, b) => Number(priority.has(b.symbol)) - Number(priority.has(a.symbol)) || ageOf(b) - ageOf(a));

  if (due.length > 0 && twelveDataConfigured()) {
    // Claim each symbol so parallel requests don't pay for the same refresh.
    const claimed: FeedRef[] = [];
    for (const f of due.slice(0, 20)) if (await claimRefresh(`td:${f.symbol}`, 5)) claimed.push(f);
    const credits = await takeTwelveDataCredits(claimed.length);
    const batch = claimed.slice(0, credits);
    if (batch.length > 0) {
      const fresh = await twelveDataQuotes(batch);
      await Promise.all(
        batch.map(async (f) => {
          const r = fresh.get(f.symbol) ?? { quote: null, error: "No data returned" };
          await writeCache(quoteKey(f.symbol), r as unknown as Prisma.InputJsonValue, r.error);
          if (r.quote || !cached.has(quoteKey(f.symbol)))
            cached.set(quoteKey(f.symbol), { data: r, fetchedAt: new Date(), error: r.error });
          else cached.set(quoteKey(f.symbol), { ...cached.get(quoteKey(f.symbol))!, error: r.error });
        }),
      );
    }
  }

  for (const f of feeds) {
    const c = cached.get(quoteKey(f.symbol));
    if (c?.data.quote) out.set(f.symbol, { quote: c.data.quote, error: c.error });
    else
      out.set(f.symbol, {
        quote: null,
        error:
          c?.error ??
          (twelveDataConfigured() ? "Waiting for the first price" : "Twelve Data API key is not configured"),
      });
  }
}

const BAR_TTL_SEC: Record<CandleTimeframe, number> = {
  "1m": 60,
  "5m": 120,
  "15m": 300,
  "30m": 300,
  "1h": 600,
  "4h": 1800,
  "1d": 3600,
};

export type BarsResult = { bars: Bar[]; fetchedAt: number; error: string | null };

/** Chart history, oldest first (up to ~500 bars). */
export async function getBars(feed: FeedRef, tf: CandleTimeframe): Promise<BarsResult> {
  if (feed.provider === "BINANCE") {
    try {
      return { bars: await binanceBars(feed, tf, { limit: 500 }), fetchedAt: Date.now(), error: null };
    } catch (err) {
      return { bars: [], fetchedAt: Date.now(), error: err instanceof Error ? err.message : "Binance unavailable" };
    }
  }
  const key = barsKey(feed.symbol, tf);
  const cached = (await readCache<Bar[]>([key])).get(key);
  const fresh = cached && Date.now() - cached.fetchedAt.getTime() < BAR_TTL_SEC[tf] * 1000;
  if (fresh || !twelveDataConfigured()) {
    return cached
      ? { bars: cached.data, fetchedAt: cached.fetchedAt.getTime(), error: cached.error }
      : { bars: [], fetchedAt: Date.now(), error: "Twelve Data API key is not configured" };
  }
  if ((await claimRefresh(`td:${key}`, 10)) && (await takeTwelveDataCredits(1)) === 1) {
    try {
      const bars = await twelveDataBars(feed, tf, { limit: 500 });
      await writeCache(key, bars as unknown as Prisma.InputJsonValue, null);
      return { bars, fetchedAt: Date.now(), error: null };
    } catch (err) {
      const error = err instanceof Error ? err.message : "Twelve Data unavailable";
      await writeCache(key, (cached?.data ?? []) as unknown as Prisma.InputJsonValue, error);
      return { bars: cached?.data ?? [], fetchedAt: cached?.fetchedAt.getTime() ?? Date.now(), error };
    }
  }
  return cached
    ? { bars: cached.data, fetchedAt: cached.fetchedAt.getTime(), error: cached.error }
    : { bars: [], fetchedAt: Date.now(), error: "Market data budget reached; try again in a minute" };
}

/**
 * One-minute bars from `sinceMs` to now, for the engine's catch-up checks
 * (stop loss, take profit, expiry) after a gap. Reuses the chart cache when it
 * already covers the range. Returns null when history can't be fetched.
 */
export async function getMinuteBarsSince(feed: FeedRef, sinceMs: number): Promise<Bar[] | null> {
  const from = Math.floor(sinceMs / 60_000) * 60;
  try {
    if (feed.provider === "BINANCE") {
      const bars = await binanceBars(feed, "1m", { startMs: from * 1000, limit: 1000 });
      return bars.filter((b) => b[0] >= from);
    }
    const key = barsKey(feed.symbol, "1m");
    const cached = (await readCache<Bar[]>([key])).get(key);
    if (cached && Date.now() - cached.fetchedAt.getTime() < 60_000 && cached.data.length && cached.data[0][0] <= from)
      return cached.data.filter((b) => b[0] >= from);
    if (!twelveDataConfigured() || (await takeTwelveDataCredits(1)) !== 1) return null;
    const bars = await twelveDataBars(feed, "1m", { startMs: from * 1000, limit: 5000 });
    return bars.filter((b) => b[0] >= from);
  } catch {
    return null;
  }
}

export function barSeconds(tf: CandleTimeframe) {
  return TIMEFRAME_SECONDS[tf];
}

/** Provider health for the admin status panel. */
export async function marketDataStatus() {
  const [binance, usage, errors, latest] = await Promise.all([
    binancePing(),
    twelveDataUsage(),
    db.marketCache.findMany({
      where: { error: { not: null }, key: { startsWith: "q:" } },
      select: { key: true, error: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
      take: 10,
    }),
    db.marketCache.findFirst({
      where: { key: { startsWith: "q:" }, error: null },
      orderBy: { fetchedAt: "desc" },
      select: { fetchedAt: true },
    }),
  ]);
  return {
    binance,
    twelveData: {
      configured: twelveDataConfigured(),
      usage,
      lastSuccessAt: latest?.fetchedAt ?? null,
      errors: errors.map((e) => ({ symbol: e.key.slice(2), error: e.error!, at: e.updatedAt })),
    },
  };
}
