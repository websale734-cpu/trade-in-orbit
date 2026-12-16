import "server-only";
import type { Bar, CandleTimeframe, FeedRef, QuoteResult } from "./types";

/**
 * Binance public market data (no key needed): real-time best bid/ask and
 * candles for crypto pairs. Same REST host the rest of the site already uses.
 */
const BASE = process.env.BINANCE_REST_URL ?? "https://data-api.binance.vision";

/** Book tickers are cached for one second per server instance (Binance is free and fast). */
const BOOK_TTL_MS = 1_000;
const DAY_TTL_MS = 60_000;
const book = new Map<string, { bid: number; ask: number; at: number }>();
const day = new Map<string, { pct: number; at: number }>();

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { cache: "no-store", signal: AbortSignal.timeout(5_000) });
  if (!res.ok) throw new Error(`Binance ${res.status}`);
  return (await res.json()) as T;
}

/** Best bid/ask for the given pairs in one request, cached per pair for a second. */
async function bookTickers(symbols: string[]): Promise<Map<string, { bid: number; ask: number; at: number }>> {
  const now = Date.now();
  const stale = symbols.filter((s) => !((book.get(s)?.at ?? 0) > now - BOOK_TTL_MS));
  if (stale.length > 0) {
    const q = encodeURIComponent(JSON.stringify(stale));
    const rows = await getJson<{ symbol: string; bidPrice: string; askPrice: string }[]>(
      `/api/v3/ticker/bookTicker?symbols=${q}`,
    );
    for (const r of rows) book.set(r.symbol, { bid: Number(r.bidPrice), ask: Number(r.askPrice), at: Date.now() });
  }
  return book;
}

/** 24-hour change in percent, cached for a minute. */
async function dayChange(symbols: string[]): Promise<Map<string, number>> {
  const now = Date.now();
  const stale = symbols.filter((s) => !((day.get(s)?.at ?? 0) > now - DAY_TTL_MS));
  if (stale.length > 0) {
    const q = encodeURIComponent(JSON.stringify(stale));
    const rows = await getJson<{ symbol: string; openPrice: string; lastPrice: string }[]>(
      `/api/v3/ticker/24hr?type=MINI&symbols=${q}`,
    ).catch(() => []);
    for (const r of rows) {
      const open = Number(r.openPrice);
      if (open > 0) day.set(r.symbol, { pct: ((Number(r.lastPrice) - open) / open) * 100, at: Date.now() });
    }
  }
  return new Map([...day].map(([k, v]) => [k, v.pct]));
}

export async function binanceQuotes(feeds: FeedRef[]): Promise<Map<string, QuoteResult>> {
  const out = new Map<string, QuoteResult>();
  if (feeds.length === 0) return out;
  try {
    const symbols = feeds.map((f) => f.providerSymbol);
    const [tickers, changes] = await Promise.all([bookTickers(symbols), dayChange(symbols)]);
    for (const f of feeds) {
      const t = tickers.get(f.providerSymbol);
      if (!t || !(t.bid > 0) || !(t.ask > 0)) {
        out.set(f.symbol, { quote: null, error: `No Binance price for ${f.providerSymbol}` });
        continue;
      }
      const pct = changes.get(f.providerSymbol);
      out.set(f.symbol, {
        quote: {
          symbol: f.symbol,
          bid: t.bid,
          ask: t.ask,
          providerTime: t.at,
          fetchedAt: t.at,
          marketOpen: null,
          changePct: pct !== undefined && Number.isFinite(pct) ? pct : null,
          source: "BINANCE",
        },
        error: null,
      });
    }
  } catch (err) {
    // Serve the last real prices we have, with their true timestamps: the engine
    // labels them Delayed (and refuses to trade on them) once they are too old.
    const msg = err instanceof Error ? err.message : "Binance unavailable";
    for (const f of feeds) {
      const t = book.get(f.providerSymbol);
      out.set(
        f.symbol,
        t
          ? {
              quote: {
                symbol: f.symbol,
                bid: t.bid,
                ask: t.ask,
                providerTime: t.at,
                fetchedAt: t.at,
                marketOpen: null,
                changePct: day.get(f.providerSymbol)?.pct ?? null,
                source: "BINANCE",
              },
              error: msg,
            }
          : { quote: null, error: msg },
      );
    }
  }
  return out;
}

const INTERVAL: Record<CandleTimeframe, string> = {
  "1m": "1m",
  "5m": "5m",
  "15m": "15m",
  "30m": "30m",
  "1h": "1h",
  "4h": "4h",
  "1d": "1d",
};

/** Up to `limit` candles, oldest first; `startMs` fetches forward from a point in time. */
export async function binanceBars(
  feed: FeedRef,
  tf: CandleTimeframe,
  opts: { limit?: number; startMs?: number } = {},
): Promise<Bar[]> {
  const params = new URLSearchParams({
    symbol: feed.providerSymbol,
    interval: INTERVAL[tf],
    limit: String(Math.min(1000, opts.limit ?? 500)),
  });
  if (opts.startMs) params.set("startTime", String(opts.startMs));
  const rows = await getJson<[number, string, string, string, string][]>(`/api/v3/klines?${params}`);
  return rows.map((r) => [Math.floor(r[0] / 1000), Number(r[1]), Number(r[2]), Number(r[3]), Number(r[4])]);
}

/** Cheap reachability check for the admin status panel. */
export async function binancePing(): Promise<{ ok: boolean; ms: number; error?: string }> {
  const t = Date.now();
  try {
    await getJson("/api/v3/ping");
    return { ok: true, ms: Date.now() - t };
  } catch (err) {
    return { ok: false, ms: Date.now() - t, error: err instanceof Error ? err.message : "unreachable" };
  }
}
