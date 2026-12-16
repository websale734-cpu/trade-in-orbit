import { pointOf, roundPrice, type Side } from "./calc";

/**
 * Pure trigger rules for the simulated trading engine (no database, no I/O),
 * so they are deterministic and unit-tested. Documented for customers on the
 * Trading rules page.
 *
 * Prices here are PLATFORM prices on the relevant side (spread included):
 *   - positions are checked on the CLOSE side (a BUY closes at the bid),
 *   - pending orders on the OPEN side (a BUY order fills at the ask).
 *
 * Fill rules:
 *   - A level that the price moves through continuously fills AT the level.
 *   - A level the price jumped past (a gap: the first price seen after the
 *     previous check, or a 1-minute bar's opening price, is already beyond it)
 *     fills at that first available price, which may be worse (stop loss) or
 *     better (take profit) than the level.
 *   - If one 1-minute bar touches both stop loss and take profit, the stop
 *     loss is assumed to have been hit first.
 *   - Expiry settles at the price at the expiry time: the live price when the
 *     engine runs on time, otherwise the opening price of that minute's bar.
 *   - A trailing stop follows the best price by its distance; during a
 *     catch-up it moves at the end of each 1-minute bar.
 */

export type CloseReasonCode = "STOP_LOSS" | "TAKE_PROFIT" | "TRAILING_STOP" | "EXPIRY";

export type PositionState = {
  side: Side;
  digits: number;
  stopLoss: number | null;
  takeProfit: number | null;
  trailingPoints: number | null;
  /** ms since epoch, or null for no expiry. */
  expiresAt: number | null;
  /** Close-side price at the previous check (null if never checked). */
  lastPrice: number | null;
};

export type PositionOutcome =
  | { kind: "open"; stopLoss: number | null; lastPrice: number | null }
  | { kind: "close"; reason: CloseReasonCode; price: number; at: number; stopLoss: number | null };

/** A 1-minute bar on the relevant side: [startMs, open, high, low, close]. */
export type SideBar = [number, number, number, number, number];

const slHit = (side: Side, sl: number, p: number) => (side === "BUY" ? p <= sl : p >= sl);
const tpHit = (side: Side, tp: number, p: number) => (side === "BUY" ? p >= tp : p <= tp);

function trail(s: PositionState, sl: number | null, best: number): number | null {
  if (!s.trailingPoints) return sl;
  const dist = s.trailingPoints * pointOf(s.digits);
  if (s.side === "BUY") {
    const c = roundPrice(best - dist, s.digits, "down");
    return sl === null || c > sl ? c : sl;
  }
  const c = roundPrice(best + dist, s.digits, "up");
  return sl === null || c < sl ? c : sl;
}

const slReason = (s: PositionState): CloseReasonCode => (s.trailingPoints ? "TRAILING_STOP" : "STOP_LOSS");

/**
 * Check one live price. `continuous` = the previous check was recent and saw a
 * valid price (so a crossed level counts as "moved through", not a gap).
 */
export function evaluateLive(s: PositionState, price: number, now: number, continuous: boolean): PositionOutcome {
  if (s.expiresAt !== null && now >= s.expiresAt)
    return { kind: "close", reason: "EXPIRY", price, at: now, stopLoss: s.stopLoss };
  const prev = continuous ? s.lastPrice : null;
  if (s.stopLoss !== null && slHit(s.side, s.stopLoss, price)) {
    const through = prev !== null && !slHit(s.side, s.stopLoss, prev);
    return { kind: "close", reason: slReason(s), price: through ? s.stopLoss : price, at: now, stopLoss: s.stopLoss };
  }
  if (s.takeProfit !== null && tpHit(s.side, s.takeProfit, price)) {
    const through = prev !== null && !tpHit(s.side, s.takeProfit, prev);
    return {
      kind: "close",
      reason: "TAKE_PROFIT",
      price: through ? s.takeProfit : price,
      at: now,
      stopLoss: s.stopLoss,
    };
  }
  return { kind: "open", stopLoss: trail(s, s.stopLoss, price), lastPrice: price };
}

/** Replay 1-minute bars (oldest first) after a gap in checks. */
export function evaluateBars(s: PositionState, bars: SideBar[]): PositionOutcome {
  let sl = s.stopLoss;
  let last = s.lastPrice;
  for (const [t, o, h, l, c] of bars) {
    const end = t + 60_000;
    if (s.expiresAt !== null && s.expiresAt < end) {
      // The minute containing the expiry (or a later one, if bars are missing) settles it.
      return { kind: "close", reason: "EXPIRY", price: o, at: Math.max(t, s.expiresAt), stopLoss: sl };
    }
    const st = { ...s, stopLoss: sl };
    // Gap at the bar's open.
    if (sl !== null && slHit(s.side, sl, o))
      return { kind: "close", reason: slReason(st), price: o, at: t, stopLoss: sl };
    if (s.takeProfit !== null && tpHit(s.side, s.takeProfit, o))
      return { kind: "close", reason: "TAKE_PROFIT", price: o, at: t, stopLoss: sl };
    const worst = s.side === "BUY" ? l : h;
    const best = s.side === "BUY" ? h : l;
    // Stop loss first when both are inside the same bar.
    if (sl !== null && slHit(s.side, sl, worst))
      return { kind: "close", reason: slReason(st), price: sl, at: t, stopLoss: sl };
    if (s.takeProfit !== null && tpHit(s.side, s.takeProfit, best))
      return { kind: "close", reason: "TAKE_PROFIT", price: s.takeProfit, at: t, stopLoss: sl };
    sl = trail(s, sl, best);
    last = c;
  }
  return { kind: "open", stopLoss: sl, lastPrice: last };
}

// ---------------------------------------------------------------------------
// Pending orders
// ---------------------------------------------------------------------------

export type PendingType = "BUY_LIMIT" | "SELL_LIMIT" | "BUY_STOP" | "SELL_STOP";
export type OrderState = { type: PendingType; price: number; expiresAt: number | null };
export type OrderOutcome =
  { kind: "wait" } | { kind: "fill"; price: number; at: number } | { kind: "expire"; at: number };

/** Has the open-side price reached the order's trigger? */
function triggered(type: PendingType, level: number, p: number) {
  switch (type) {
    case "BUY_LIMIT":
      return p <= level;
    case "SELL_LIMIT":
      return p >= level;
    case "BUY_STOP":
      return p >= level;
    case "SELL_STOP":
      return p <= level;
  }
}

/** Limit orders fill at their price or better; stop orders at their price, or the gap price if it jumped past. */
function fillPrice(o: OrderState, first: number, gapped: boolean) {
  if (!gapped) return o.price;
  if (o.type === "BUY_LIMIT") return Math.min(o.price, first);
  if (o.type === "SELL_LIMIT") return Math.max(o.price, first);
  return first; // stops: market price after the gap
}

export function evaluateOrderLive(o: OrderState, price: number, now: number, prev: number | null): OrderOutcome {
  if (o.expiresAt !== null && now >= o.expiresAt) return { kind: "expire", at: o.expiresAt };
  if (!triggered(o.type, o.price, price)) return { kind: "wait" };
  const gapped = prev === null || triggered(o.type, o.price, prev);
  return { kind: "fill", price: fillPrice(o, price, gapped), at: now };
}

export function evaluateOrderBars(o: OrderState, bars: SideBar[]): OrderOutcome {
  for (const [t, op, h, l] of bars) {
    if (o.expiresAt !== null && o.expiresAt <= t) return { kind: "expire", at: o.expiresAt };
    if (triggered(o.type, o.price, op)) return { kind: "fill", price: fillPrice(o, op, true), at: t };
    const reach = o.type === "BUY_LIMIT" || o.type === "SELL_STOP" ? l : h;
    if (triggered(o.type, o.price, reach)) return { kind: "fill", price: o.price, at: t };
  }
  return { kind: "wait" };
}

/** Convert provider mid bars ([startSec, o, h, l, c]) to one side of the platform quote. */
export function sideBars(
  bars: [number, number, number, number, number][],
  side: "bid" | "ask",
  spreadPoints: number,
  digits: number,
): SideBar[] {
  const half = (spreadPoints * pointOf(digits)) / 2;
  const adj = side === "bid" ? -half : half;
  const r = (x: number) => roundPrice(x + adj, digits, side === "bid" ? "down" : "up");
  return bars.map(([t, o, h, l, c]) => [t * 1000, r(o), r(h), r(l), r(c)]);
}
