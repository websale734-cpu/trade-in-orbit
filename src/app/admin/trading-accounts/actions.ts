"use server";

import { revalidatePath } from "next/cache";
import { assertPermission, audit, ForbiddenError } from "@/server/admin/rbac";
import { notify } from "@/server/notify/notifications";
import { TradingError } from "@/server/sim/core";
import { addSimActivity, correctSimActivity, correctSimTrade, editSimFigure } from "@/server/sim/account-admin";
import { ACTIVITY_KINDS, EDITABLE_FIGURES, shortRef, type AddableKind } from "@/lib/sim/activity";
import type { EditableFigure, FigureMode } from "@/lib/sim/activity";
import type { FormState } from "@/components/ui/form";

/**
 * Admin -> Account management actions (the customer's Account & Statements
 * page). Permission is checked on the server for every call (trading.adjust:
 * Admin and Super admin), and every change is written to the append-only audit
 * log with the administrator, time, previous value, new value and reason.
 */

function failure(err: unknown): FormState {
  if (err instanceof ForbiddenError) return { error: "You don't have permission to do that." };
  if (err instanceof TradingError) return { error: err.message };
  console.error("[admin/account-management]", err);
  return { error: "Something went wrong. Nothing was changed." };
}

const money = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");

function refresh(userId: string) {
  revalidatePath(`/admin/trading-accounts/${userId}`);
  revalidatePath(`/admin/users/${userId}`);
  revalidatePath("/trading/account");
}

async function tellCustomer(userId: string, amount: number, next: number, what: string) {
  await notify(userId, {
    type: "ACCOUNT",
    title: what,
    body: `${amount > 0 ? "+" : "-"}${money(Math.abs(amount))} on your simulated trading account (simulated money, not withdrawable). New balance: ${money(next)}.`,
    link: "/trading/account",
  }).catch(() => {});
}

/** Set / increase / decrease balance, equity, available funds or free margin. */
export async function editFigure(_p: FormState | undefined, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPermission("trading.adjust");
    const userId = str(fd, "userId");
    const field = str(fd, "field") as EditableFigure;
    const mode = str(fd, "mode") as FigureMode;
    const reason = str(fd, "reason").trim();
    const note = str(fd, "note").trim();
    const r = await editSimFigure({
      actor: { id: admin.id, name: admin.name },
      userId,
      field,
      mode,
      value: str(fd, "value"),
      reason,
      note,
    });
    const label = EDITABLE_FIGURES[field];
    await audit(
      admin,
      "trading.edit_figure",
      { type: "journal_entry", id: r.entryId },
      {
        adminName: admin.name,
        userId,
        field,
        mode,
        summary: `${label}: ${mode}`,
        previous: r.figureBefore,
        new: r.figureAfter,
        previousBalance: r.previous,
        amount: r.amount,
        newBalance: r.next,
        reason,
        note: note || null,
        simulated: true,
      },
    );
    await tellCustomer(userId, r.amount, r.next, r.amount > 0 ? "Simulated funds added" : "Simulated funds removed");
    refresh(userId);
    return {
      message: `${label}: ${money(r.figureBefore)} → ${money(r.figureAfter)}. Recorded as a ${r.amount > 0 ? "credit" : "debit"} of ${money(Math.abs(r.amount))}.`,
    };
  } catch (err) {
    return failure(err);
  }
}

/** Add an activity record. */
export async function addActivity(_p: FormState | undefined, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPermission("trading.adjust");
    const userId = str(fd, "userId");
    const kind = str(fd, "kind") as AddableKind;
    const reason = str(fd, "reason").trim();
    const r = await addSimActivity({
      actor: { id: admin.id, name: admin.name },
      userId,
      kind,
      direction: str(fd, "direction") as "credit" | "debit",
      amount: str(fd, "amount"),
      description: str(fd, "description"),
      reason,
    });
    await audit(
      admin,
      "trading.add_activity",
      { type: "journal_entry", id: r.entryId },
      {
        adminName: admin.name,
        userId,
        kind,
        summary: `Added ${r.label} (ref ${shortRef(r.entryId)})`,
        previous: r.previous,
        new: r.next,
        amount: r.amount,
        description: str(fd, "description").trim(),
        reason,
        simulated: true,
      },
    );
    await tellCustomer(userId, r.amount, r.next, `${r.label} on your trading account`);
    refresh(userId);
    return {
      message: `${r.label} of ${money(Math.abs(r.amount))} added (ref ${shortRef(r.entryId)}). Balance ${money(r.previous)} → ${money(r.next)}.`,
    };
  } catch (err) {
    return failure(err);
  }
}

/** Correct an activity record's amount and/or description (the original is kept). */
export async function correctActivity(_p: FormState | undefined, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPermission("trading.adjust");
    const userId = str(fd, "userId");
    const reason = str(fd, "reason").trim();
    const r = await correctSimActivity({
      actor: { id: admin.id, name: admin.name },
      userId,
      entryId: str(fd, "entryId"),
      amount: str(fd, "amount"),
      description: str(fd, "description"),
      reason,
    });
    const amountChanged = r.previousAmount !== r.newAmount;
    await audit(
      admin,
      "trading.correct_activity",
      { type: "journal_entry", id: r.entryId },
      {
        adminName: admin.name,
        userId,
        summary: `Corrected ref ${shortRef(r.entryId)}`,
        previous: amountChanged ? r.previousAmount : r.previousDescription,
        new: amountChanged ? r.newAmount : r.newDescription,
        previousAmount: r.previousAmount,
        newAmount: r.newAmount,
        previousDescription: r.previousDescription,
        newDescription: r.newDescription,
        correctionEntryId: r.correctionEntryId,
        balanceBefore: r.balanceBefore,
        balanceAfter: r.balanceAfter,
        reason,
        simulated: true,
      },
    );
    if (amountChanged && r.balanceAfter !== null)
      await tellCustomer(
        userId,
        r.newAmount - r.previousAmount,
        r.balanceAfter,
        `Correction on your trading account (ref ${shortRef(r.entryId)})`,
      );
    refresh(userId);
    return {
      message: amountChanged
        ? `Ref ${shortRef(r.entryId)} corrected: ${money(r.previousAmount)} → ${money(r.newAmount)}. The difference was posted as a correction; the original is kept.`
        : `Ref ${shortRef(r.entryId)} description corrected. The original wording is kept on record.`,
    };
  } catch (err) {
    return failure(err);
  }
}

/** Post a correction linked to a closed trade (the trade's own result is not changed). */
export async function correctTrade(_p: FormState | undefined, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPermission("trading.adjust");
    const userId = str(fd, "userId");
    const reason = str(fd, "reason").trim();
    const r = await correctSimTrade({
      actor: { id: admin.id, name: admin.name },
      userId,
      positionId: str(fd, "positionId"),
      direction: str(fd, "direction") as "credit" | "debit",
      amount: str(fd, "amount"),
      reason,
    });
    await audit(
      admin,
      "trading.correct_trade",
      { type: "sim_position", id: r.positionId },
      {
        adminName: admin.name,
        userId,
        summary: `Trade correction on ${r.symbol} (trade ${shortRef(r.positionId)})`,
        previous: r.previous,
        new: r.next,
        amount: r.amount,
        entryId: r.entryId,
        reason,
        simulated: true,
      },
    );
    await tellCustomer(userId, r.amount, r.next, `${ACTIVITY_KINDS.trade_correction}: ${r.symbol}`);
    refresh(userId);
    return {
      message: `Trade correction of ${money(r.amount)} on ${r.symbol} recorded (ref ${shortRef(r.entryId)}). Balance ${money(r.previous)} → ${money(r.next)}.`,
    };
  } catch (err) {
    return failure(err);
  }
}
