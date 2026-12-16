/**
 * Market data shapes. This layer only READS prices from external providers; it
 * knows nothing about accounts, spreads or trades (the simulated trading
 * engine consumes it, never the other way round).
 */

export type ProviderName = "BINANCE" | "TWELVE_DATA";

/** A provider's latest price for one symbol, before any platform spread. */
export type RawQuote = {
  /** Platform instrument symbol, e.g. "EURUSD". */
  symbol: string;
  /** Best bid / ask from the provider (equal to the last price when the provider has no order book). */
  bid: number;
  ask: number;
  /** When the provider says this price was current (ms since epoch). */
  providerTime: number;
  /** When we fetched it (ms since epoch). */
  fetchedAt: number;
  /** false = the provider reports the market closed; null = not reported (24/7 markets). */
  marketOpen: boolean | null;
  /** Change versus the previous session close, in percent, when the provider gives it. */
  changePct: number | null;
  source: ProviderName;
};

export type QuoteResult = { quote: RawQuote | null; error: string | null };

export const CANDLE_TIMEFRAMES = ["1m", "5m", "15m", "30m", "1h", "4h", "1d"] as const;
export type CandleTimeframe = (typeof CANDLE_TIMEFRAMES)[number];
export const TIMEFRAME_SECONDS: Record<CandleTimeframe, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "30m": 1800,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
};
export function isCandleTimeframe(v: string): v is CandleTimeframe {
  return (CANDLE_TIMEFRAMES as readonly string[]).includes(v);
}

/** [openTimeSeconds, open, high, low, close] — provider trade/mid prices. */
export type Bar = [number, number, number, number, number];

/** What the engine needs to know about where an instrument's prices come from. */
export type FeedRef = { symbol: string; provider: ProviderName; providerSymbol: string };
