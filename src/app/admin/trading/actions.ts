"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertPermission, audit, ForbiddenError } from "@/server/admin/rbac";
import { saveSetting } from "@/server/settings";
import { notify } from "@/server/notify/notifications";
import { TradingError } from "@/server/sim/core";
import { adjustSimBalance, instrumentSchema, setTradingStatus, updateInstrument } from "@/server/sim/admin";
import { runEngine } from "@/server/sim/processor";
import { adminClosePosition } from "@/server/sim/engine";
import { CANDLE_TIMEFRAMES } from "@/server/market-data/types";
import type { FormState } from "@/components/ui/form";

/**
 * Trading Management actions. Permission is checked server-side on every call
 * and every change is written to the append-only audit log. Staff can
 * configure the engine and adjust simulated balances, but can't set trade
 * prices or outcomes.
 */

function failure(err: unknown): FormState {
  if (err instanceof ForbiddenError) return { error: "You don't have permission to do that." };
  if (err instanceof TradingError) return { error: err.message };
  console.error("[admin/trading]", err);
  return { error: "Something went wrong. Nothing was changed." };
}

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function adjustSim(_p: FormState | undefined, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPermission("trading.adjust");
    const userId = String(fd.get("userId") ?? "");
    const r = await adjustSimBalance({
      actor: { id: admin.id, name: admin.name },
      userId,
      amount: String(fd.get("amount") ?? ""),
      reason: String(fd.get("reason") ?? ""),
      note: String(fd.get("note") ?? ""),
    });
    await audit(
      admin,
      "trading.adjust",
      { type: "journal_entry", id: r.entryId },
      {
        adminName: admin.name,
        userId,
        previousBalance: r.previous,
        amount: r.amount,
        newBalance: r.next,
        reason: String(fd.get("reason") ?? "").trim(),
        note: String(fd.get("note") ?? "").trim() || null,
        simulated: true,
      },
    );
    await notify(userId, {
      type: "ACCOUNT",
      title: r.amount > 0 ? "Simulated funds added" : "Simulated funds removed",
      body: `${r.amount > 0 ? "+" : "-"}${money(Math.abs(r.amount))} on your simulated trading account (simulated money, not withdrawable). New balance: ${money(r.next)}.`,
      link: "/trading/account",
    }).catch(() => {});
    revalidatePath(`/admin/users/${userId}`);
    revalidatePath("/admin/trading");
    return { message: `Done: ${money(r.previous)} → ${money(r.next)} (simulated).` };
  } catch (err) {
    return failure(err);
  }
}

/** Admin -> Trading accounts: set a customer's simulated balance to an exact figure. */
export async function setSimBalance(_p: FormState | undefined, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPermission("trading.adjust");
    const userId = String(fd.get("userId") ?? "");
    const reason = String(fd.get("reason") ?? "").trim();
    const note = String(fd.get("note") ?? "").trim();
    const r = await adjustSimBalance({
      actor: { id: admin.id, name: admin.name },
      userId,
      setTo: String(fd.get("balance") ?? ""),
      reason,
      note,
    });
    await audit(
      admin,
      "trading.adjust",
      { type: "journal_entry", id: r.entryId },
      {
        adminName: admin.name,
        userId,
        mode: "set_balance",
        previousBalance: r.previous,
        amount: r.amount,
        newBalance: r.next,
        reason,
        note: note || null,
        simulated: true,
      },
    );
    await notify(userId, {
      type: "ACCOUNT",
      title: r.amount > 0 ? "Simulated funds added" : "Simulated funds removed",
      body: `${r.amount > 0 ? "+" : "-"}${money(Math.abs(r.amount))} on your simulated trading account (simulated money, not withdrawable). New balance: ${money(r.next)}.`,
      link: "/trading/account",
    }).catch(() => {});
    revalidatePath(`/admin/users/${userId}`);
    revalidatePath(`/admin/trading-accounts/${userId}`);
    return { message: `Balance set: ${money(r.previous)} → ${money(r.next)} (simulated).` };
  } catch (err) {
    return failure(err);
  }
}

/** Admin -> Trading accounts: close a customer's position at the current live market price. */
export async function closeSimPosition(_p: FormState | undefined, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPermission("trading.manage");
    const d = z
      .object({
        positionId: z.string().min(10).max(40),
        reason: z.string().trim().min(5, "Give a reason (at least 5 characters).").max(500),
        lots: z
          .string()
          .trim()
          .regex(/^(d+(.d+)?)?$/, "Enter the lots to close, e.g. 0.05, or leave it empty to close it all.")
          .optional(),
      })
      .safeParse({
        positionId: fd.get("positionId"),
        reason: fd.get("reason"),
        lots: (fd.get("lots") as string | null) ?? undefined,
      });
    if (!d.success) return { error: d.error.issues[0].message };
    const lots = d.data.lots ? Number(d.data.lots) : undefined;
    if (lots !== undefined && !(lots > 0)) return { error: "Enter more than 0 lots." };
    const r = await adminClosePosition(d.data.positionId, lots);
    await audit(
      admin,
      "trading.close_position",
      { type: "sim_position", id: d.data.positionId },
      {
        adminName: admin.name,
        userId: r.userId,
        symbol: r.symbol,
        lots: r.closedLots,
        price: r.price,
        profitUsd: r.profitUsd,
        reason: d.data.reason,
        simulated: true,
      },
    );
    await notify(r.userId, {
      type: "ACCOUNT",
      title: `Position closed by Trade In Orbit: ${r.symbol}`,
      body: `Your simulated ${r.side} ${r.closedLots} ${r.symbol} position was closed by Trade In Orbit at the market price ${r.price.toFixed(r.digits)}. Result: ${r.profitUsd < 0 ? "-" : ""}${money(Math.abs(r.profitUsd))} (simulated).`,
      link: "/trading?tab=closed",
    }).catch(() => {});
    revalidatePath(`/admin/trading-accounts/${r.userId}`);
    return {
      message: `Closed ${r.closedLots} lots of ${r.symbol} at ${r.price.toFixed(r.digits)}: ${r.profitUsd < 0 ? "-" : ""}${money(Math.abs(r.profitUsd))}.`,
    };
  } catch (err) {
    return failure(err);
  }
}

export async function setSimStatus(_p: FormState | undefined, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPermission("trading.manage");
    const d = z
      .object({
        userId: z.string().min(10).max(40),
        status: z.enum(["ENABLED", "CLOSE_ONLY", "DISABLED"]),
        reason: z.string().trim().min(5, "Give a reason (at least 5 characters).").max(500),
      })
      .safeParse({ userId: fd.get("userId"), status: fd.get("status"), reason: fd.get("reason") });
    if (!d.success) return { error: d.error.issues[0].message };
    const ta = await setTradingStatus(admin, d.data.userId, d.data.status);
    await audit(
      admin,
      "trading.account_status",
      { type: "trading_account", id: ta.id },
      {
        userId: d.data.userId,
        status: d.data.status,
        reason: d.data.reason,
      },
    );
    revalidatePath(`/admin/users/${d.data.userId}`);
    revalidatePath("/admin/trading/accounts");
    return { message: `Trading permission set to ${d.data.status.replace("_", " ").toLowerCase()}.` };
  } catch (err) {
    return failure(err);
  }
}

export async function saveInstrument(_p: FormState | undefined, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPermission("trading.manage");
    const symbol = String(fd.get("symbol") ?? "");
    const parsed = instrumentSchema.safeParse({
      name: fd.get("name"),
      providerSymbol: fd.get("providerSymbol"),
      digits: fd.get("digits"),
      contractSize: fd.get("contractSize"),
      minLots: fd.get("minLots"),
      maxLots: fd.get("maxLots"),
      lotStep: fd.get("lotStep"),
      spreadPoints: fd.get("spreadPoints"),
      commissionPerLot: fd.get("commissionPerLot"),
      leverage: fd.get("leverage"),
      maxQuoteAgeSec: fd.get("maxQuoteAgeSec"),
      sortOrder: fd.get("sortOrder"),
      enabled: fd.get("enabled") === "on",
      tradingEnabled: fd.get("tradingEnabled") === "on",
      delayedFeed: fd.get("delayedFeed") === "on",
    });
    if (!parsed.success) return { error: parsed.error.issues[0].message };
    const { before, after } = await updateInstrument(symbol, parsed.data);
    const changed = Object.keys(parsed.data).filter(
      (k) => String(before[k as keyof typeof before]) !== String(after[k as keyof typeof after]),
    );
    await audit(
      admin,
      "trading.instrument",
      { type: "instrument", id: symbol },
      {
        changed: Object.fromEntries(
          changed.map((k) => [
            k,
            { from: String(before[k as keyof typeof before]), to: String(after[k as keyof typeof after]) },
          ]),
        ),
      },
    );
    revalidatePath("/admin/trading/instruments");
    return {
      message: changed.length ? `${symbol} saved (${changed.join(", ")}). Applies within 10 seconds.` : "No changes.",
    };
  } catch (err) {
    return failure(err);
  }
}

const num = (v: FormDataEntryValue | null) => Number(String(v ?? "").replace(/,/g, ""));

export async function saveTradingSettings(_p: FormState | undefined, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPermission("trading.manage");
    const durations = String(fd.get("durations") ?? "")
      .split(/[\s,]+/)
      .filter(Boolean)
      .map((x) => {
        const m = x
          .trim()
          .toLowerCase()
          .match(/^(\d+)\s*([mhd])$/);
        return m ? Number(m[1]) * { m: 60, h: 3_600, d: 86_400 }[m[2] as "m" | "h" | "d"] : NaN;
      });
    if (durations.some((d) => !Number.isFinite(d)))
      return { error: "Durations: use values like 1m, 15m, 1h, 4h, 1d separated by commas." };
    const value = {
      enabled: fd.get("enabled") === "on",
      timeframes: CANDLE_TIMEFRAMES.filter((t) => fd.get(`tf_${t}`) === "on"),
      durations: [...new Set(durations)].sort((a, b) => a - b),
      allowNoExpiry: fd.get("allowNoExpiry") === "on",
      minTradeUsd: num(fd.get("minTradeUsd")),
      maxTradeUsd: num(fd.get("maxTradeUsd")),
      maxOpenPositions: num(fd.get("maxOpenPositions")),
      maxPendingOrders: num(fd.get("maxPendingOrders")),
      marginCallPct: num(fd.get("marginCallPct")),
      stopOutPct: num(fd.get("stopOutPct")),
      pendingOrders: fd.get("pendingOrders") === "on",
      trailingStops: fd.get("trailingStops") === "on",
      partialClose: fd.get("partialClose") === "on",
    };
    const err = await saveSetting("trading", value, admin.id);
    if (err) return { error: err };
    await audit(admin, "trading.settings", { type: "setting", id: "trading" }, value);
    revalidatePath("/admin/trading/settings");
    return { message: "Trading settings saved. Changes apply within 15 seconds." };
  } catch (err) {
    return failure(err);
  }
}

export async function runEngineNow(): Promise<FormState> {
  try {
    const admin = await assertPermission("trading.manage");
    const r = await runEngine({ force: true });
    await audit(admin, "trading.engine_run", undefined, { ...r, errors: r.errors?.length ?? 0 });
    revalidatePath("/admin/trading");
    return r.errors?.length
      ? { error: `Engine ran with ${r.errors.length} error(s): ${r.errors[0]}` }
      : {
          message: `Engine ran in ${r.ms} ms: ${r.checked} positions checked, ${r.closed} closed, ${r.filled} orders filled.`,
        };
  } catch (err) {
    return failure(err);
  }
}
