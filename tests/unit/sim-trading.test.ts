import { describe, expect, it } from "vitest";
import {
  applySpread,
  lotsError,
  lotsForAmount,
  marginUsd,
  notionalUsd,
  pendingPriceError,
  pointValueUsd,
  profitUsd,
  remainingLabel,
  stopsError,
  usdRate,
  type InstrumentSpec,
} from "@/lib/sim/calc";
import {
  evaluateBars,
  evaluateLive,
  evaluateOrderBars,
  evaluateOrderLive,
  sideBars,
  type PositionState,
} from "@/lib/sim/triggers";

const eurusd: InstrumentSpec = {
  symbol: "EURUSD",
  name: "Euro / US Dollar",
  category: "FOREX",
  quoteCurrency: "USD",
  digits: 5,
  contractSize: 100_000,
  minLots: 0.01,
  maxLots: 50,
  lotStep: 0.01,
  spreadPoints: 12,
  commissionPerLot: 7,
  leverage: 100,
  tradingEnabled: true,
};

describe("simulated trading formulas", () => {
  it("widens the provider price by the spread, split evenly", () => {
    expect(applySpread(1.0769, 1.0769, 12, 5)).toEqual({ bid: 1.07684, ask: 1.07696 });
    // Odd spreads round outwards (never narrower than configured).
    expect(applySpread(100, 100, 3, 2)).toEqual({ bid: 99.98, ask: 100.02 });
  });

  it("computes forex profit, notional and margin", () => {
    // 1 lot EURUSD, +10 pips = +100 USD.
    expect(profitUsd("BUY", 1, 100_000, 1.07, 1.071, 1)).toBeCloseTo(100, 6);
    expect(profitUsd("SELL", 0.5, 100_000, 1.07, 1.071, 1)).toBeCloseTo(-50, 6);
    expect(notionalUsd(1, 100_000, 1.07, 1)).toBeCloseTo(107_000, 6);
    expect(marginUsd(107_000, 100)).toBeCloseTo(1_070, 6);
    expect(pointValueUsd(1, eurusd, 1)).toBeCloseTo(1, 9); // 1 point = 0.00001 x 100,000
  });

  it("converts quote currencies to USD", () => {
    expect(usdRate("USD", {})).toBe(1);
    expect(usdRate("USDT", {})).toBe(1);
    expect(usdRate("JPY", { USDJPY: 150 })).toBeCloseTo(1 / 150, 12);
    expect(usdRate("GBP", { GBPUSD: 1.25 })).toBe(1.25);
    expect(usdRate("CHF", {})).toBeNull();
    // USDJPY: +1 yen on 1 lot = 100,000 JPY = 666.67 USD at 150.
    expect(profitUsd("BUY", 1, 100_000, 150, 151, 1 / 150)).toBeCloseTo(666.6667, 3);
  });

  it("validates volume against min, max and step", () => {
    expect(lotsError(0.01, eurusd)).toBeNull();
    expect(lotsError(0.005, eurusd)).toMatch(/Minimum/);
    expect(lotsError(51, eurusd)).toMatch(/Maximum/);
    expect(lotsError(0.015, eurusd)).toMatch(/multiple/);
    expect(lotsForAmount(10_700, eurusd, 1.07, 1)).toBe(0.1);
  });

  it("requires stops on the correct side of the market", () => {
    expect(stopsError("BUY", 1.07, 1.06, 1.08)).toBeNull();
    expect(stopsError("BUY", 1.07, 1.075, null)).toMatch(/below/);
    expect(stopsError("SELL", 1.07, 1.06, null)).toMatch(/above/);
    expect(stopsError("SELL", 1.07, 1.08, 1.06)).toBeNull();
  });

  it("checks pending order prices against the market", () => {
    const q = { bid: 1.07, ask: 1.0702 };
    expect(pendingPriceError("BUY_LIMIT", 1.069, q)).toBeNull();
    expect(pendingPriceError("BUY_LIMIT", 1.071, q)).toMatch(/below/);
    expect(pendingPriceError("BUY_STOP", 1.071, q)).toBeNull();
    expect(pendingPriceError("SELL_LIMIT", 1.069, q)).toMatch(/above/);
    expect(pendingPriceError("SELL_STOP", 1.069, q)).toBeNull();
  });

  it("formats remaining time", () => {
    expect(remainingLabel(65_000)).toBe("1m 05s");
    expect(remainingLabel(3 * 3_600_000 + 5 * 60_000)).toBe("3h 05m");
    expect(remainingLabel(0)).toBe("Expiring");
  });
});

const buy = (o: Partial<PositionState> = {}): PositionState => ({
  side: "BUY",
  digits: 5,
  stopLoss: 1.06,
  takeProfit: 1.08,
  trailingPoints: null,
  expiresAt: null,
  lastPrice: 1.07,
  ...o,
});

describe("live trigger checks", () => {
  it("fills a stop loss crossed continuously at the level", () => {
    const r = evaluateLive(buy(), 1.0598, 1000, true);
    expect(r).toMatchObject({ kind: "close", reason: "STOP_LOSS", price: 1.06 });
  });

  it("fills a gapped stop loss at the first available price", () => {
    const r = evaluateLive(buy(), 1.05, 1000, false);
    expect(r).toMatchObject({ kind: "close", reason: "STOP_LOSS", price: 1.05 });
  });

  it("fills take profit at the level, or better after a gap", () => {
    expect(evaluateLive(buy(), 1.0801, 1, true)).toMatchObject({ reason: "TAKE_PROFIT", price: 1.08 });
    expect(evaluateLive(buy(), 1.09, 1, false)).toMatchObject({ reason: "TAKE_PROFIT", price: 1.09 });
  });

  it("closes at expiry with the live price", () => {
    expect(evaluateLive(buy({ expiresAt: 500 }), 1.071, 600, true)).toMatchObject({ reason: "EXPIRY", price: 1.071 });
  });

  it("moves a trailing stop only in the profitable direction", () => {
    const s = buy({ stopLoss: 1.069, takeProfit: null, trailingPoints: 100 }); // 100 points = 0.001
    const up = evaluateLive(s, 1.0725, 1, true);
    expect(up).toMatchObject({ kind: "open", stopLoss: 1.0715 });
    const down = evaluateLive({ ...s, stopLoss: 1.0715 }, 1.072, 2, true);
    expect(down).toMatchObject({ kind: "open", stopLoss: 1.0715 });
    const hit = evaluateLive({ ...s, stopLoss: 1.0715, lastPrice: 1.072 }, 1.0714, 3, true);
    expect(hit).toMatchObject({ kind: "close", reason: "TRAILING_STOP", price: 1.0715 });
  });

  it("does the mirror image for sells", () => {
    const s: PositionState = {
      side: "SELL",
      digits: 2,
      stopLoss: 110,
      takeProfit: 90,
      trailingPoints: null,
      expiresAt: null,
      lastPrice: 100,
    };
    expect(evaluateLive(s, 110.5, 1, true)).toMatchObject({ reason: "STOP_LOSS", price: 110 });
    expect(evaluateLive(s, 89, 1, true)).toMatchObject({ reason: "TAKE_PROFIT", price: 90 });
    expect(evaluateLive(s, 100, 1, true)).toMatchObject({ kind: "open" });
  });
});

describe("catch-up from 1-minute bars", () => {
  const t0 = 1_700_000_000_000;
  it("finds the first bar that touched a level", () => {
    const r = evaluateBars(buy(), [
      [t0, 1.07, 1.075, 1.065, 1.072],
      [t0 + 60_000, 1.072, 1.0805, 1.071, 1.079],
      [t0 + 120_000, 1.079, 1.079, 1.05, 1.055],
    ]);
    expect(r).toMatchObject({ kind: "close", reason: "TAKE_PROFIT", price: 1.08, at: t0 + 60_000 });
  });

  it("assumes stop loss first when one bar touches both", () => {
    const r = evaluateBars(buy(), [[t0, 1.07, 1.085, 1.055, 1.07]]);
    expect(r).toMatchObject({ reason: "STOP_LOSS", price: 1.06 });
  });

  it("uses the open price when a bar gaps through a level", () => {
    const r = evaluateBars(buy(), [[t0, 1.05, 1.052, 1.049, 1.05]]);
    expect(r).toMatchObject({ reason: "STOP_LOSS", price: 1.05 });
  });

  it("settles expiry at the opening price of the expiry minute", () => {
    const r = evaluateBars(buy({ expiresAt: t0 + 90_000 }), [
      [t0, 1.07, 1.071, 1.069, 1.0705],
      [t0 + 60_000, 1.0706, 1.0712, 1.07, 1.071],
      [t0 + 120_000, 1.071, 1.09, 1.071, 1.09],
    ]);
    expect(r).toMatchObject({ reason: "EXPIRY", price: 1.0706, at: t0 + 90_000 });
  });

  it("keeps the position open and trails the stop when nothing triggers", () => {
    const r = evaluateBars(buy({ stopLoss: 1.069, takeProfit: null, trailingPoints: 100 }), [
      [t0, 1.07, 1.073, 1.0695, 1.072],
      [t0 + 60_000, 1.0725, 1.074, 1.0722, 1.0735],
    ]);
    expect(r).toMatchObject({ kind: "open", stopLoss: 1.073, lastPrice: 1.0735 });
  });

  it("converts provider bars to the bid side using the spread", () => {
    const bars = sideBars([[1, 1.0769, 1.077, 1.0768, 1.0769]], "bid", 12, 5);
    expect(bars[0]).toEqual([1000, 1.07684, 1.07694, 1.07674, 1.07684]);
  });
});

describe("pending orders", () => {
  it("fills a buy limit at its price, or better after a gap", () => {
    const o = { type: "BUY_LIMIT" as const, price: 1.07, expiresAt: null };
    expect(evaluateOrderLive(o, 1.0701, 1, 1.0705)).toEqual({ kind: "wait" });
    expect(evaluateOrderLive(o, 1.0695, 1, 1.0705)).toEqual({ kind: "fill", price: 1.07, at: 1 });
    expect(evaluateOrderLive(o, 1.069, 1, null)).toEqual({ kind: "fill", price: 1.069, at: 1 });
  });

  it("fills a sell stop at the market price after a gap", () => {
    const o = { type: "SELL_STOP" as const, price: 1.06, expiresAt: null };
    expect(evaluateOrderBars(o, [[0, 1.059, 1.06, 1.058, 1.059]])).toEqual({ kind: "fill", price: 1.059, at: 0 });
    expect(evaluateOrderBars(o, [[0, 1.061, 1.062, 1.0595, 1.06]])).toEqual({ kind: "fill", price: 1.06, at: 0 });
  });

  it("expires orders that never triggered", () => {
    const o = { type: "BUY_STOP" as const, price: 1.08, expiresAt: 5 };
    expect(evaluateOrderLive(o, 1.07, 10, 1.07)).toEqual({ kind: "expire", at: 5 });
    expect(evaluateOrderBars(o, [[10, 1.07, 1.075, 1.069, 1.07]])).toEqual({ kind: "expire", at: 5 });
  });
});
