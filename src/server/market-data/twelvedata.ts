import "server-only";
import type { Bar, CandleTimeframe, FeedRef, QuoteResult } from "./types";

/**
 * Twelve Data (https://twelvedata.com): forex, metals, US stocks and indices.
 * Needs TWELVEDATA_API_KEY. Every symbol in a request costs one API credit;
 * callers must take credits from ./budget first.
 */
const BASE = "https://api.twelvedata.com";

export function twelveDataConfigured(): boolean {
  return !!process.env.TWELVEDATA_API_KEY;
}

type TdError = { status: "error"; code?: number; message?: string };
type TdQuote = {
  symbol: string;
  timestamp?: number;
  last_quote_at?: number;
  close?: string;
  percent_change?: string;
  is_market_open?: boolean;
};

function isError(x: unknown): x is TdError {
  return typeof x === "object" && x !== null && (x as { status?: string }).status === "error";
}

/** Keep provider error text short and free of the API key. */
function cleanError(e: TdError | Error | unknown): string {
  const msg = e instanceof Error ? e.message : isError(e) ? `${e.code ?? ""} ${e.message ?? "error"}`.trim() : "error";
  return msg.replace(/apikey=[^&\s]+/gi, "apikey=***").slice(0, 300);
}

async function call(path: string, params: Record<string, string>): Promise<unknown> {
  const key = process.env.TWELVEDATA_API_KEY;
  if (!key) throw new Error("Twelve Data API key is not configured");
  const qs = new URLSearchParams({ ...params, apikey: key });
  const res = await fetch(`${BASE}${path}?${qs}`, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
  if (!res.ok) throw new Error(`Twelve Data HTTP ${res.status}`);
  return res.json();
}

/** Latest price for each feed (one batched request). */
export async function twelveDataQuotes(feeds: FeedRef[]): Promise<Map<string, QuoteResult>> {
  const out = new Map<string, QuoteResult>();
  if (feeds.length === 0) return out;
  let body: unknown;
  try {
    body = await call("/quote", { symbol: feeds.map((f) => f.providerSymbol).join(","), interval: "1min" });
  } catch (err) {
    for (const f of feeds) out.set(f.symbol, { quote: null, error: cleanError(err) });
    return out;
  }
  // A single symbol returns the object itself; several return { [providerSymbol]: object }.
  const bySymbol = (f: FeedRef): unknown =>
    feeds.length === 1 ? body : (body as Record<string, unknown> | null)?.[f.providerSymbol];
  if (feeds.length > 1 && isError(body)) {
    for (const f of feeds) out.set(f.symbol, { quote: null, error: cleanError(body) });
    return out;
  }
  const now = Date.now();
  for (const f of feeds) {
    const q = bySymbol(f);
    if (!q || isError(q)) {
      out.set(f.symbol, { quote: null, error: q ? cleanError(q) : "No data returned" });
      continue;
    }
    const t = q as TdQuote;
    const price = Number(t.close);
    if (!(price > 0)) {
      out.set(f.symbol, { quote: null, error: "Provider returned no price" });
      continue;
    }
    // last_quote_at is when the price was current; fall back to the 1-minute bar time.
    const providerTime = (t.last_quote_at ?? t.timestamp ?? 0) * 1000;
    const pct = Number(t.percent_change);
    out.set(f.symbol, {
      quote: {
        symbol: f.symbol,
        bid: price,
        ask: price,
        providerTime: providerTime > 0 ? Math.min(providerTime, now) : 0,
        fetchedAt: now,
        marketOpen: typeof t.is_market_open === "boolean" ? t.is_market_open : null,
        changePct: Number.isFinite(pct) ? pct : null,
        source: "TWELVE_DATA",
      },
      error: null,
    });
  }
  return out;
}

const INTERVAL: Record<CandleTimeframe, string> = {
  "1m": "1min",
  "5m": "5min",
  "15m": "15min",
  "30m": "30min",
  "1h": "1h",
  "4h": "4h",
  "1d": "1day",
};

const fmtUtc = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

/** Candles, oldest first. `startMs` fetches forward from a point in time. */
export async function twelveDataBars(
  feed: FeedRef,
  tf: CandleTimeframe,
  opts: { limit?: number; startMs?: number } = {},
): Promise<Bar[]> {
  const params: Record<string, string> = {
    symbol: feed.providerSymbol,
    interval: INTERVAL[tf],
    outputsize: String(Math.min(5000, opts.limit ?? 500)),
    timezone: "UTC",
    order: "ASC",
  };
  if (opts.startMs) params.start_date = fmtUtc(opts.startMs);
  const body = await call("/time_series", params);
  if (isError(body)) {
    // "No data is available" for a range in the future/closed market is not a failure.
    if ((body.message ?? "").toLowerCase().includes("no data")) return [];
    throw new Error(cleanError(body));
  }
  const values = (body as { values?: { datetime: string; open: string; high: string; low: string; close: string }[] })
    .values;
  if (!Array.isArray(values)) return [];
  const bars: Bar[] = values.map((v) => [
    Math.floor(
      Date.parse(`${v.datetime.length <= 10 ? `${v.datetime}T00:00:00` : v.datetime.replace(" ", "T")}Z`) / 1000,
    ),
    Number(v.open),
    Number(v.high),
    Number(v.low),
    Number(v.close),
  ]);
  return bars.filter((b) => Number.isFinite(b[0]) && b.slice(1).every((x) => x > 0)).sort((a, b) => a[0] - b[0]);
}
