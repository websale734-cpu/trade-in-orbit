/**
 * Simulated-trading formulas shared by the browser (calculator, live P&L) and
 * the server. The server engine settles with exact decimals (src/server/sim);
 * these number versions follow the same rules for display.
 *
 * Conventions (MetaTrader-style):
 *   - BUY opens at the ASK and closes at the BID; SELL opens at the BID and closes at the ASK.
 *   - Profit = (close - open) x direction x lots x contract size, in the quote
 *     currency, converted to simulated USD at the quote->USD rate.
 *   - Margin = notional (USD) / leverage. Commission is per lot, charged when the position opens.
 */

export type Side = "BUY" | "SELL";

export type InstrumentSpec = {
  symbol: string;
  name: string;
  category: "FOREX" | "METAL" | "CRYPTO" | "STOCK" | "INDEX";
  quoteCurrency: string;
  digits: number;
  contractSize: number;
  minLots: number;
  maxLots: number;
  lotStep: number;
  spreadPoints: number;
  commissionPerLot: number;
  leverage: number;
  tradingEnabled: boolean;
};

export const dir = (side: Side) => (side === "BUY" ? 1 : -1);
export const pointOf = (digits: number) => 10 ** -digits;

/** Round to the instrument's price digits. */
export function roundPrice(price: number, digits: number, mode: "nearest" | "down" | "up" = "nearest") {
  const f = 10 ** digits;
  const x = price * f;
  // Small epsilon so 1.07689 * 1e5 = 107688.99999 doesn't round down a whole point.
  const r = mode === "down" ? Math.floor(x + 1e-7) : mode === "up" ? Math.ceil(x - 1e-7) : Math.round(x);
  return r / f;
}

/** Platform bid/ask: the provider's bid/ask widened by the spread, split evenly. */
export function applySpread(rawBid: number, rawAsk: number, spreadPoints: number, digits: number) {
  const half = (spreadPoints * pointOf(digits)) / 2;
  return { bid: roundPrice(rawBid - half, digits, "down"), ask: roundPrice(rawAsk + half, digits, "up") };
}

export const openSidePrice = (side: Side, q: { bid: number; ask: number }) => (side === "BUY" ? q.ask : q.bid);
export const closeSidePrice = (side: Side, q: { bid: number; ask: number }) => (side === "BUY" ? q.bid : q.ask);

/** Rate that converts an amount in `currency` to USD, from instrument mid prices (symbol -> mid). */
export function usdRate(currency: string, mids: Record<string, number | undefined>): number | null {
  const c = currency.toUpperCase();
  if (c === "USD" || c === "USDT") return 1;
  const direct = mids[`${c}USD`];
  if (direct && direct > 0) return direct;
  const inverse = mids[`USD${c}`];
  if (inverse && inverse > 0) return 1 / inverse;
  return null;
}

export function profitUsd(side: Side, lots: number, contractSize: number, open: number, close: number, rate: number) {
  return (close - open) * dir(side) * lots * contractSize * rate;
}

export function notionalUsd(lots: number, contractSize: number, price: number, rate: number) {
  return lots * contractSize * price * rate;
}

export function marginUsd(notional: number, leverage: number) {
  return notional / Math.max(1, leverage);
}

/** USD value of a one-point move for the given lots. */
export function pointValueUsd(lots: number, spec: Pick<InstrumentSpec, "contractSize" | "digits">, rate: number) {
  return lots * spec.contractSize * pointOf(spec.digits) * rate;
}

/** Lot count snapped down to the step and checked against min/max. */
export function snapLots(lots: number, spec: Pick<InstrumentSpec, "lotStep" | "minLots" | "maxLots">) {
  const steps = Math.floor(lots / spec.lotStep + 1e-9);
  const snapped = Number((steps * spec.lotStep).toFixed(8));
  return Math.min(spec.maxLots, snapped);
}

export function lotsError(lots: number, spec: Pick<InstrumentSpec, "lotStep" | "minLots" | "maxLots">): string | null {
  if (!Number.isFinite(lots) || lots <= 0) return "Enter a volume greater than zero.";
  if (lots < spec.minLots - 1e-12) return `Minimum volume is ${spec.minLots} lots.`;
  if (lots > spec.maxLots + 1e-12) return `Maximum volume is ${spec.maxLots} lots.`;
  const steps = lots / spec.lotStep;
  if (Math.abs(steps - Math.round(steps)) > 1e-6) return `Volume must be a multiple of ${spec.lotStep}.`;
  return null;
}

/** Lots for a target notional amount in USD (rounded down to the step). */
export function lotsForAmount(amountUsd: number, spec: InstrumentSpec, price: number, rate: number) {
  const perLot = spec.contractSize * price * rate;
  if (!(perLot > 0)) return 0;
  return snapLots(amountUsd / perLot, spec);
}

/**
 * Stop loss / take profit must sit on the right side of the reference price
 * (the close-side price for an open position, the trigger price for a pending order).
 */
export function stopsError(side: Side, ref: number, sl: number | null, tp: number | null): string | null {
  if (sl !== null && !(sl > 0)) return "Stop loss must be a positive price.";
  if (tp !== null && !(tp > 0)) return "Take profit must be a positive price.";
  if (side === "BUY") {
    if (sl !== null && sl >= ref) return "For a buy, the stop loss must be below the current bid.";
    if (tp !== null && tp <= ref) return "For a buy, the take profit must be above the current bid.";
  } else {
    if (sl !== null && sl <= ref) return "For a sell, the stop loss must be above the current ask.";
    if (tp !== null && tp >= ref) return "For a sell, the take profit must be below the current ask.";
  }
  return null;
}

/** Pending order trigger must make sense against the current market. */
export function pendingPriceError(
  type: "BUY_LIMIT" | "SELL_LIMIT" | "BUY_STOP" | "SELL_STOP",
  price: number,
  q: { bid: number; ask: number },
): string | null {
  if (!(price > 0)) return "Enter a valid order price.";
  if (type === "BUY_LIMIT" && price >= q.ask) return "A buy limit must be below the current ask.";
  if (type === "BUY_STOP" && price <= q.ask) return "A buy stop must be above the current ask.";
  if (type === "SELL_LIMIT" && price <= q.bid) return "A sell limit must be above the current bid.";
  if (type === "SELL_STOP" && price >= q.bid) return "A sell stop must be below the current bid.";
  return null;
}

export const orderSide = (type: string): Side => (type.startsWith("BUY") ? "BUY" : "SELL");

/** Human-readable duration, e.g. 3600 -> "1 hour". */
export function durationLabel(seconds: number | null): string {
  if (seconds === null) return "Until closed";
  const units: [number, string][] = [
    [86_400, "day"],
    [3_600, "hour"],
    [60, "minute"],
  ];
  for (const [n, name] of units)
    if (seconds % n === 0) {
      const v = seconds / n;
      return `${v} ${name}${v === 1 ? "" : "s"}`;
    }
  return `${seconds} seconds`;
}

/** "2h 05m", "4m 09s", "12s" for a remaining time in ms. */
export function remainingLabel(ms: number): string {
  if (ms <= 0) return "Expiring";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3_600);
  const m = Math.floor((s % 3_600) / 60);
  const sec = s % 60;
  const p2 = (n: number) => String(n).padStart(2, "0");
  if (d > 0) return `${d}d ${p2(h)}h`;
  if (h > 0) return `${h}h ${p2(m)}m`;
  if (m > 0) return `${m}m ${p2(sec)}s`;
  return `${sec}s`;
}

export const CATEGORY_LABELS: Record<InstrumentSpec["category"], string> = {
  FOREX: "Forex",
  METAL: "Metals",
  CRYPTO: "Crypto",
  STOCK: "Stocks",
  INDEX: "Indices",
};

/** "crypto", "forex and crypto", "forex, metals and crypto"... for the categories on offer. */
export function marketsPhrase(categories: Iterable<InstrumentSpec["category"]>): string {
  const set = new Set(categories);
  const words = (Object.keys(CATEGORY_LABELS) as InstrumentSpec["category"][])
    .filter((c) => set.has(c))
    .map((c) => CATEGORY_LABELS[c].toLowerCase());
  if (words.length <= 1) return words[0] ?? "markets";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}
