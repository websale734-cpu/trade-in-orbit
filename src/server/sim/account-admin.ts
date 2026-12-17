import "server-only";
import { db } from "../db";
import { postEntry } from "../ledger";
import { valuePositions } from "./account";
import {
  D,
  TX,
  TradingError,
  cents,
  ensureTradingAccount,
  lockAccount,
  quotesWithConversion,
  simLedgerAccount,
  simSystem,
  SIM_ASSET,
  SYS,
  type Dec,
} from "./core";
import {
  ACTIVITY_KINDS,
  EDITABLE_FIGURES,
  shortRef,
  type AddableKind,
  type EditableFigure,
  type FigureMode,
} from "@/lib/sim/activity";
import type { Prisma, TradingAccount } from "@/generated/prisma/client";

/**
 * Admin -> Account management: changes to a customer's SIMULATED trading
 * account, as shown on their Account & Statements page.
 *
 * Every change is a real, labelled ledger entry (ADJUSTMENT) against the
 * customer's one simulated balance, so the page, the terminal and statements
 * all read the same records:
 *  - Balance, equity, available funds and free margin are set by crediting or
 *    debiting the balance by the difference. Equity and free margin depend on
 *    open positions at live prices, so those targets use the floating P/L at
 *    the moment of saving.
 *  - Activity can be added (credit, debit, simulated funding or withdrawal,
 *    adjustment) and corrected. A correction never changes the original: an
 *    amount correction posts the difference as its own entry, and both the old
 *    and new wording are kept in sim_activity_corrections (append-only).
 *  - A trade correction is a separate entry linked to a closed trade. The trade's
 *    own result, the deals, volume and trade counts are never rewritten.
 * Nothing can be backdated: every entry carries the time it was recorded.
 */

export type Actor = { id: string; name: string };

const MAX = new D(1_000_000_000);

/** Parse a money amount typed by staff ("2,500.50", "$100"). */
function parseMoney(raw: string, opts: { label: string; allowZero?: boolean }): Dec {
  const clean = raw.trim().replace(/[,$\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean))
    throw new TradingError(`Enter the ${opts.label} as a positive number with up to 2 decimals, e.g. 2500.50.`);
  const v = new D(clean);
  if (!opts.allowZero && v.isZero()) throw new TradingError(`The ${opts.label} can't be zero.`);
  if (v.gt(MAX)) throw new TradingError("That amount is too large.");
  return v;
}

function text(raw: string | undefined, label: string, min: number, max: number) {
  const s = (raw ?? "").trim().replace(/\s+/g, " ");
  if (s.length < min || s.length > max) throw new TradingError(`${label} must be ${min}–${max} characters.`);
  return s;
}

async function customerAccount(userId: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, role: true } });
  if (!user || user.role !== "USER") throw new TradingError("Customer not found.", "NOT_FOUND");
  return ensureTradingAccount(userId);
}

async function heldMargin(tx: Prisma.TransactionClient, ta: TradingAccount) {
  const m = await tx.simPosition.aggregate({
    where: { tradingAccountId: ta.id, status: "OPEN" },
    _sum: { marginUsd: true },
  });
  return new D(m._sum.marginUsd ?? 0);
}

/**
 * Post one administrative entry to the customer's simulated balance. The caller
 * holds the account lock. A debit may not take money held as margin.
 */
async function postAdjustment(
  tx: Prisma.TransactionClient,
  args: {
    ta: TradingAccount;
    userId: string;
    actor: Actor;
    amount: Dec;
    description: string;
    reason: string;
    metadata: Record<string, Prisma.InputJsonValue | null>;
  },
) {
  if (args.amount.isZero()) throw new TradingError("The amount can't be zero.");
  const la = await simLedgerAccount(tx, args.ta.accountId);
  const previous = la.balance;
  if (args.amount.isNegative()) {
    const held = await heldMargin(tx, args.ta);
    const free = previous.minus(held);
    if (args.amount.abs().gt(free))
      throw new TradingError(
        held.isZero()
          ? `The balance is ${previous.toFixed(2)}, so at most ${free.toFixed(2)} can be taken off.`
          : `The balance can't go below the ${held.toFixed(2)} held as margin by open positions (at most ${free.toFixed(2)} can be taken off). Close positions first.`,
        "FUNDS",
      );
  }
  const pool = await simSystem(tx, SYS.adjustments);
  const next = previous.plus(args.amount);
  const entry = await postEntry(tx, {
    type: "ADJUSTMENT",
    description: args.description,
    userId: args.userId,
    reason: args.reason,
    metadata: {
      simulated: true,
      actorId: args.actor.id,
      adminName: args.actor.name,
      accountId: args.ta.accountId,
      previousBalance: previous.toFixed(2),
      newBalance: next.toFixed(2),
      customerLabel: args.amount.isNegative() ? "Simulated debit" : "Simulated credit",
      ...args.metadata,
    },
    postings: [
      { ledgerAccountId: la.id, assetCode: SIM_ASSET, amount: args.amount },
      { ledgerAccountId: pool.id, assetCode: SIM_ASSET, amount: args.amount.negated() },
    ],
  });
  return { entryId: entry.id, previous: Number(previous), amount: Number(args.amount), next: Number(next) };
}

const money = (x: Dec | number) =>
  `$${Number(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ---------------------------------------------------------------------------
// Account figures
// ---------------------------------------------------------------------------

/**
 * Set, increase or decrease one of the editable account figures. Each is
 * reached by crediting or debiting the balance; the entry records which figure
 * was edited, its value before and the value aimed for.
 */
export async function editSimFigure(input: {
  actor: Actor;
  userId: string;
  field: EditableFigure;
  mode: FigureMode;
  value: string;
  reason: string;
  note?: string;
}) {
  if (!(input.field in EDITABLE_FIGURES)) throw new TradingError("Choose a figure to edit.");
  if (!["set", "increase", "decrease"].includes(input.mode)) throw new TradingError("Choose how to change it.");
  const label = EDITABLE_FIGURES[input.field].toLowerCase();
  const value = parseMoney(input.value, {
    label: input.mode === "set" ? `new ${label}` : "amount",
    allowZero: input.mode === "set",
  });
  const reason = text(input.reason, "The reason", 5, 500);
  const note = (input.note ?? "").trim().slice(0, 160);
  const ta = await customerAccount(input.userId);

  // Equity and free margin include floating P/L: value the open positions at live
  // prices first (outside the lock), then check under the lock that they haven't changed.
  const priceBased = input.mode === "set" && (input.field === "equity" || input.field === "freeMargin");
  let floating = new D(0);
  let valuedIds: string[] = [];
  if (priceBased) {
    const open = await db.simPosition.findMany({
      where: { tradingAccountId: ta.id, status: "OPEN" },
      include: { instrument: true },
    });
    if (open.length) {
      const symbols = [...new Set(open.map((p) => p.symbol))];
      const { quotes } = await quotesWithConversion(symbols, { priority: symbols });
      const views = valuePositions(open, quotes);
      const unpriced = views.filter((v) => v.pnlUsd === null).map((v) => v.symbol);
      if (unpriced.length)
        throw new TradingError(
          `No price for ${[...new Set(unpriced)].join(", ")} right now, so ${label} can't be worked out. Try again shortly, or edit the balance instead.`,
          "MARKET",
        );
      floating = cents(new D(views.reduce((s, v) => s + (v.pnlUsd ?? 0), 0)));
      valuedIds = open.map((p) => p.id).sort();
    }
  }

  return db.$transaction(async (tx) => {
    await lockAccount(tx, ta.id);
    const la = await simLedgerAccount(tx, ta.accountId);
    const balance = la.balance;
    const held = await heldMargin(tx, ta);
    if (priceBased) {
      const now = await tx.simPosition.findMany({
        where: { tradingAccountId: ta.id, status: "OPEN" },
        select: { id: true },
      });
      if (
        now
          .map((p) => p.id)
          .sort()
          .join() !== valuedIds.join()
      )
        throw new TradingError("Positions changed while saving. Check the figures and try again.");
    }
    const before = {
      balance,
      available: balance.minus(held),
      equity: balance.plus(floating),
      freeMargin: balance.plus(floating).minus(held),
    }[input.field];
    const amount = cents(
      input.mode === "set" ? value.minus(before) : input.mode === "increase" ? value : value.negated(),
    );
    if (amount.isZero()) throw new TradingError(`The ${label} is already ${money(before)}.`);
    const r = await postAdjustment(tx, {
      ta,
      userId: input.userId,
      actor: input.actor,
      amount,
      description:
        note ||
        (amount.isNegative() ? "Simulated funds removed by Trade In Orbit" : "Simulated funds added by Trade In Orbit"),
      reason,
      metadata: {
        activityKind: amount.isNegative() ? "debit" : "credit",
        mode: input.field === "balance" && input.mode === "set" ? "set_balance" : `${input.mode}_${input.field}`,
        field: input.field,
        figureBefore: before.toFixed(2),
        figureAfter: before.plus(amount).toFixed(2),
        floatingPnlUsed: priceBased ? floating.toFixed(2) : null,
      },
    });
    return { ...r, field: input.field, figureBefore: Number(before), figureAfter: Number(before.plus(amount)) };
  }, TX);
}

// ---------------------------------------------------------------------------
// Account activity
// ---------------------------------------------------------------------------

/** Add an activity record (credit, debit, simulated funding or withdrawal, adjustment). */
export async function addSimActivity(input: {
  actor: Actor;
  userId: string;
  kind: AddableKind;
  /** Only for "adjustment": which way it goes. */
  direction?: "credit" | "debit";
  amount: string;
  description: string;
  reason: string;
}) {
  const sign: Record<AddableKind, 1 | -1 | 0> = { credit: 1, funding: 1, debit: -1, withdrawal: -1, adjustment: 0 };
  if (!(input.kind in sign)) throw new TradingError("Choose the type of activity.");
  let dir = sign[input.kind];
  if (dir === 0) {
    if (input.direction !== "credit" && input.direction !== "debit")
      throw new TradingError("Choose whether the adjustment adds or removes money.");
    dir = input.direction === "credit" ? 1 : -1;
  }
  const value = parseMoney(input.amount, { label: "amount" });
  const description = text(input.description, "The description", 3, 160);
  const reason = text(input.reason, "The reason", 5, 500);
  const ta = await customerAccount(input.userId);
  return db.$transaction(async (tx) => {
    await lockAccount(tx, ta.id);
    const r = await postAdjustment(tx, {
      ta,
      userId: input.userId,
      actor: input.actor,
      amount: dir === 1 ? value : value.negated(),
      description,
      reason,
      metadata: { activityKind: input.kind, mode: "add_activity" },
    });
    return { ...r, kind: input.kind, label: ACTIVITY_KINDS[input.kind] };
  }, TX);
}

type Meta = Record<string, unknown>;

/** The administrative entry on the customer's simulated account, with its current (corrected) amount and wording. */
async function correctableEntry(tx: Prisma.TransactionClient, ta: TradingAccount, entryId: string) {
  const entry = await tx.journalEntry.findUnique({
    where: { id: entryId },
    include: {
      postings: { where: { ledgerAccount: { accountId: ta.accountId } } },
      corrections: { orderBy: { createdAt: "desc" }, take: 1 },
      correctionFor: { select: { id: true } },
    },
  });
  const posting = entry?.postings[0];
  if (!entry || !posting) throw new TradingError("That activity record wasn't found on this account.", "NOT_FOUND");
  const meta = (entry.metadata ?? {}) as Meta;
  if (entry.type !== "ADJUSTMENT")
    throw new TradingError(
      "Trading results (profit, loss and commission) can't be edited. Use a trade correction instead, which is shown separately.",
    );
  if (meta.activityKind === "correction" || entry.correctionFor)
    throw new TradingError("This is a correction. Correct the original record instead.");
  const latest = entry.corrections[0];
  return {
    entry,
    meta,
    amount: latest ? latest.newAmount : posting.amount,
    description: latest ? latest.newDescription : entry.description,
  };
}

/**
 * Correct an activity record's amount and/or description. The original stays
 * as it was; the difference in amount is posted as a separate "Correction"
 * entry, and the correction (old and new values, reason, administrator, time)
 * is stored append-only and shown to the customer.
 */
export async function correctSimActivity(input: {
  actor: Actor;
  userId: string;
  entryId: string;
  /** Corrected amount (size only; the direction stays as recorded). Empty = unchanged. */
  amount?: string;
  /** Corrected description. Empty = unchanged. */
  description?: string;
  reason: string;
}) {
  const reason = text(input.reason, "The reason", 5, 300);
  const newSize = input.amount?.trim()
    ? parseMoney(input.amount, { label: "corrected amount", allowZero: true })
    : null;
  const newDescription = input.description?.trim() ? text(input.description, "The description", 3, 160) : null;
  if (!newSize && !newDescription) throw new TradingError("Change the amount or the description.");
  const ta = await customerAccount(input.userId);

  return db.$transaction(async (tx) => {
    await lockAccount(tx, ta.id);
    const cur = await correctableEntry(tx, ta, input.entryId);
    const negative = cur.amount.isNegative() || (cur.amount.isZero() && Number(cur.entry.postings[0].amount) < 0);
    const target = newSize ? (negative ? newSize.negated() : newSize) : cur.amount;
    const delta = cents(target.minus(cur.amount));
    const description = newDescription ?? cur.description;
    if (delta.isZero() && description === cur.description) throw new TradingError("Nothing changed.");

    let correctionEntryId: string | null = null;
    let posted: Awaited<ReturnType<typeof postAdjustment>> | null = null;
    if (!delta.isZero()) {
      posted = await postAdjustment(tx, {
        ta,
        userId: input.userId,
        actor: input.actor,
        amount: delta,
        description: `Correction to ref ${shortRef(cur.entry.id)}: ${money(cur.amount)} → ${money(target)}`,
        reason,
        metadata: {
          activityKind: "correction",
          mode: "correct_activity",
          correctsEntryId: cur.entry.id,
          correctsKind: typeof cur.meta.activityKind === "string" ? cur.meta.activityKind : null,
        },
      });
      correctionEntryId = posted.entryId;
    }
    const row = await tx.simActivityCorrection.create({
      data: {
        userId: input.userId,
        entryId: cur.entry.id,
        correctionEntryId,
        previousDescription: cur.description,
        newDescription: description,
        previousAmount: cur.amount,
        newAmount: target,
        reason,
        actorId: input.actor.id,
      },
    });
    return {
      correctionId: row.id,
      entryId: cur.entry.id,
      correctionEntryId,
      previousAmount: Number(cur.amount),
      newAmount: Number(target),
      previousDescription: cur.description,
      newDescription: description,
      balanceBefore: posted?.previous ?? null,
      balanceAfter: posted?.next ?? null,
    };
  }, TX);
}

/**
 * A correction linked to a closed trade (for example a settlement problem). It
 * is a separate, labelled entry: the trade's own result, the deals, trading
 * volume and trade counts stay exactly as executed.
 */
export async function correctSimTrade(input: {
  actor: Actor;
  userId: string;
  positionId: string;
  direction: "credit" | "debit";
  amount: string;
  reason: string;
}) {
  const value = parseMoney(input.amount, { label: "correction amount" });
  if (input.direction !== "credit" && input.direction !== "debit")
    throw new TradingError("Choose whether the correction adds or removes money.");
  const reason = text(input.reason, "The reason", 5, 300);
  const ta = await customerAccount(input.userId);
  const pos = await db.simPosition.findFirst({
    where: { id: input.positionId, tradingAccountId: ta.id },
    include: { deals: { where: { entry: "OUT" }, select: { id: true } } },
  });
  if (!pos) throw new TradingError("Trade not found on this account.", "NOT_FOUND");
  if (pos.deals.length === 0)
    throw new TradingError("Only closed trades (or closed parts of a trade) can be corrected.");
  const amount = input.direction === "credit" ? value : value.negated();
  return db.$transaction(async (tx) => {
    await lockAccount(tx, ta.id);
    const r = await postAdjustment(tx, {
      ta,
      userId: input.userId,
      actor: input.actor,
      amount,
      description: `Trade correction: ${pos.side} ${Number(pos.initialLots)} ${pos.symbol} (trade ${shortRef(pos.id)})`,
      reason,
      metadata: { activityKind: "trade_correction", mode: "trade_correction", positionId: pos.id, symbol: pos.symbol },
    });
    return { ...r, symbol: pos.symbol, positionId: pos.id };
  }, TX);
}

// ---------------------------------------------------------------------------
// Admin views
// ---------------------------------------------------------------------------

/** Closed trades a correction can be linked to (newest first). */
export async function correctableTrades(userId: string, take = 30) {
  const rows = await db.simPosition.findMany({
    where: { userId, deals: { some: { entry: "OUT" } } },
    orderBy: [{ closedAt: { sort: "desc", nulls: "first" } }, { openedAt: "desc" }],
    take,
    select: {
      id: true,
      symbol: true,
      side: true,
      initialLots: true,
      status: true,
      realizedPnl: true,
      closedAt: true,
      openedAt: true,
    },
  });
  return rows.map((r) => ({
    id: r.id,
    ref: shortRef(r.id),
    label: `${r.side} ${Number(r.initialLots)} ${r.symbol}`,
    status: r.status,
    realizedPnl: Number(r.realizedPnl),
    closedAt: (r.closedAt ?? r.openedAt).toISOString(),
  }));
}

/** Every administrative action on this customer's trading account (newest first). */
export async function customerAuditLog(userId: string, take = 100) {
  const rows = await db.adminAuditLog.findMany({
    where: {
      action: { startsWith: "trading." },
      OR: [{ targetId: userId }, { details: { path: ["userId"], equals: userId } }],
    },
    orderBy: { createdAt: "desc" },
    take,
    include: { actor: { select: { name: true, email: true } } },
  });
  return rows.map((r) => {
    const d = (r.details ?? {}) as Meta;
    const str = (k: string) =>
      d[k] === undefined || d[k] === null
        ? null
        : typeof d[k] === "number"
          ? (d[k] as number).toFixed(2)
          : String(d[k]);
    return {
      id: r.id,
      at: r.createdAt.toISOString(),
      action: r.action,
      admin: r.actor?.name ?? "System",
      adminEmail: r.actor?.email ?? "",
      previous: str("previous") ?? str("previousBalance") ?? str("previousAmount") ?? str("from"),
      next: str("new") ?? str("newBalance") ?? str("newAmount") ?? str("to") ?? str("status"),
      summary:
        str("summary") ??
        (r.action === "trading.close_position"
          ? `${str("symbol") ?? ""} ${str("lots") ?? ""} lots at ${str("price") ?? "market"} · result ${str("profitUsd") ?? "0"}`
          : null),
      reason: str("reason"),
      ip: r.ip,
    };
  });
}
