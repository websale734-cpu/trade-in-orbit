"use server";

import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { db } from "@/server/db";
import { requireUser } from "@/server/auth/dal";
import { rateLimit } from "@/server/rate-limit";
import { TradingError, allInstruments } from "@/server/sim/core";
import {
  cancelOrder,
  closePosition,
  fmtPrice,
  formatUsd,
  modifyPosition,
  openPosition,
  placePendingOrder,
} from "@/server/sim/engine";

/**
 * Simulated trading actions. Everything is validated again on the server and
 * executed by the engine at the server's own price; the browser only says what
 * the customer wants.
 */

export type TradeResult = { ok: true; message: string; id?: string } | { ok: false; error: string };

const price = z.number().finite().positive().nullable().optional();
const stops = {
  stopLoss: price,
  takeProfit: price,
  trailingPoints: z.number().int().min(1).max(10_000_000).nullable().optional(),
};
const symbol = z.string().regex(/^[A-Z0-9]{2,12}$/);
const key = z.string().regex(/^[\w-]{8,100}$/);

async function guard(userId: string) {
  const rl = await rateLimit(`trading:action:${userId}`, 60, 60);
  if (!rl.ok) throw new TradingError("Too many requests. Please wait a moment.");
}

function fail(err: unknown): TradeResult {
  // Let Next.js redirects (e.g. an expired session) through.
  unstable_rethrow(err);
  if (err instanceof TradingError) return { ok: false, error: err.message };
  if (err instanceof z.ZodError) return { ok: false, error: "Some of the order details are invalid." };
  console.error("[trading] action failed:", err);
  return { ok: false, error: "Something went wrong. Nothing was executed. Please try again." };
}

async function digitsOf(sym: string) {
  return (await allInstruments()).find((i) => i.symbol === sym)?.digits ?? 5;
}

export async function openTrade(input: unknown): Promise<TradeResult> {
  try {
    const { user } = await requireUser();
    await guard(user.id);
    const d = z
      .object({
        symbol,
        side: z.enum(["BUY", "SELL"]),
        lots: z.number().finite().positive(),
        durationSec: z.number().int().positive().nullable(),
        idempotencyKey: key,
        expectedPrice: z.number().finite().positive().optional(),
        ...stops,
      })
      .parse(input);
    const { position, duplicate } = await openPosition({ userId: user.id, ...d });
    const digits = await digitsOf(d.symbol);
    return {
      ok: true,
      id: position.id,
      message: duplicate
        ? "This order was already executed."
        : `${d.side} ${d.lots} ${d.symbol} opened at ${fmtPrice(position.openPrice, digits)} (simulated).`,
    };
  } catch (err) {
    return fail(err);
  }
}

export async function placeOrder(input: unknown): Promise<TradeResult> {
  try {
    const { user } = await requireUser();
    await guard(user.id);
    const d = z
      .object({
        symbol,
        type: z.enum(["BUY_LIMIT", "SELL_LIMIT", "BUY_STOP", "SELL_STOP"]),
        lots: z.number().finite().positive(),
        price: z.number().finite().positive(),
        durationSec: z.number().int().positive().nullable(),
        validForSec: z.number().int().positive().nullable(),
        idempotencyKey: key,
        ...stops,
      })
      .parse(input);
    const { order, duplicate } = await placePendingOrder({ userId: user.id, ...d });
    const digits = await digitsOf(d.symbol);
    return {
      ok: true,
      id: order.id,
      message: duplicate
        ? "This order was already placed."
        : `${d.type.replace("_", " ")} ${d.lots} ${d.symbol} at ${fmtPrice(order.price, digits)} placed (simulated).`,
    };
  } catch (err) {
    return fail(err);
  }
}

export async function closeTrade(input: unknown): Promise<TradeResult> {
  try {
    const { user } = await requireUser();
    await guard(user.id);
    const d = z
      .object({ positionId: z.string().min(10).max(40), lots: z.number().finite().positive().optional() })
      .parse(input);
    const r = await closePosition({ userId: user.id, ...d });
    return {
      ok: true,
      message: `${r.remainingLots > 0 ? `Closed ${r.closedLots} lots` : "Position closed"} at ${r.price}. Result: ${formatUsd(r.profitUsd)} (simulated)${r.capped ? " — negative balance protection applied" : ""}.`,
    };
  } catch (err) {
    return fail(err);
  }
}

export async function modifyTrade(input: unknown): Promise<TradeResult> {
  try {
    const { user } = await requireUser();
    await guard(user.id);
    const d = z.object({ positionId: z.string().min(10).max(40), ...stops }).parse(input);
    await modifyPosition({ userId: user.id, ...d });
    return { ok: true, message: "Stop loss / take profit updated." };
  } catch (err) {
    return fail(err);
  }
}

export async function cancelPending(orderId: unknown): Promise<TradeResult> {
  try {
    const { user } = await requireUser();
    await guard(user.id);
    await cancelOrder(user.id, z.string().min(10).max(40).parse(orderId));
    return { ok: true, message: "Order cancelled." };
  } catch (err) {
    return fail(err);
  }
}

export async function toggleFavorite(sym: unknown): Promise<{ favorite: boolean }> {
  const { user } = await requireUser();
  const s = symbol.parse(sym);
  if (!(await allInstruments()).some((i) => i.symbol === s && i.enabled)) return { favorite: false };
  const where = { userId_symbol: { userId: user.id, symbol: s } };
  const existing = await db.instrumentFavorite.findUnique({ where });
  if (existing) await db.instrumentFavorite.delete({ where });
  else await db.instrumentFavorite.create({ data: { userId: user.id, symbol: s } });
  return { favorite: !existing };
}

export async function createAlert(input: unknown): Promise<TradeResult> {
  try {
    const { user } = await requireUser();
    await guard(user.id);
    const d = z
      .object({ symbol, direction: z.enum(["ABOVE", "BELOW"]), price: z.number().finite().positive() })
      .parse(input);
    const i = (await allInstruments()).find((x) => x.symbol === d.symbol && x.enabled);
    if (!i) throw new TradingError("Unknown instrument.");
    if ((await db.tradingAlert.count({ where: { userId: user.id, status: "ACTIVE" } })) >= 50)
      throw new TradingError("You can have at most 50 active price alerts.");
    await db.tradingAlert.create({
      data: { userId: user.id, symbol: d.symbol, direction: d.direction, price: Number(d.price.toFixed(i.digits)) },
    });
    return {
      ok: true,
      message: `Alert set: ${d.symbol} ${d.direction === "ABOVE" ? "at or above" : "at or below"} ${d.price.toFixed(i.digits)}.`,
    };
  } catch (err) {
    return fail(err);
  }
}

export async function cancelAlert(id: unknown): Promise<TradeResult> {
  try {
    const { user } = await requireUser();
    const r = await db.tradingAlert.updateMany({
      where: { id: z.string().min(10).max(40).parse(id), userId: user.id, status: "ACTIVE" },
      data: { status: "CANCELLED" },
    });
    if (!r.count) throw new TradingError("This alert is no longer active.");
    return { ok: true, message: "Alert removed." };
  } catch (err) {
    return fail(err);
  }
}
