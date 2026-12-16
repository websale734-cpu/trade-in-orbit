import "server-only";
import { db } from "../db";
import { SIM_ASSET } from "./core";
import type { CloseReason, OrderSide } from "@/generated/prisma/client";

/**
 * Read-only reporting for the simulated trading account: closed trades,
 * performance by period, totals and the account statement. Everything is
 * simulated money (VUSD).
 */

export type ClosedTrade = {
  dealId: string;
  positionId: string;
  symbol: string;
  digits: number;
  /** The position's direction (not the closing deal's). */
  side: OrderSide;
  lots: number;
  openPrice: number;
  closePrice: number;
  openedAt: string;
  closedAt: string;
  reason: CloseReason | null;
  profitUsd: number;
  commissionUsd: number;
  partial: boolean;
};

export async function closedTrades(userId: string, opts: { page?: number; pageSize?: number; symbol?: string } = {}) {
  const pageSize = Math.min(100, opts.pageSize ?? 20);
  const page = Math.max(1, opts.page ?? 1);
  const deals = await db.simDeal.findMany({
    where: { userId, entry: "OUT", ...(opts.symbol ? { symbol: opts.symbol } : {}) },
    orderBy: { createdAt: "desc" },
    take: pageSize + 1,
    skip: (page - 1) * pageSize,
    include: { position: true, instrument: { select: { digits: true } } },
  });
  const rows: ClosedTrade[] = deals.slice(0, pageSize).map((d) => ({
    dealId: d.id,
    positionId: d.positionId,
    symbol: d.symbol,
    digits: d.instrument.digits,
    side: d.position.side,
    lots: Number(d.lots),
    openPrice: Number(d.position.openPrice),
    closePrice: Number(d.price),
    openedAt: d.position.openedAt.toISOString(),
    closedAt: d.createdAt.toISOString(),
    reason: d.reason,
    profitUsd: Number(d.profitUsd),
    // Commission was charged on the opening deal for the whole position; show its share.
    commissionUsd: Number(d.position.commissionUsd) * (Number(d.lots) / Number(d.position.initialLots)),
    partial: Number(d.lots) < Number(d.position.initialLots),
  }));
  return { rows, hasNext: deals.length > pageSize, page };
}

export async function orderHistory(userId: string, take = 50) {
  const orders = await db.simOrder.findMany({
    where: { userId, status: { not: "PENDING" } },
    orderBy: { updatedAt: "desc" },
    take,
    include: { instrument: { select: { digits: true } } },
  });
  return orders.map((o) => ({
    id: o.id,
    symbol: o.symbol,
    digits: o.instrument.digits,
    type: o.type,
    lots: Number(o.lots),
    price: Number(o.price),
    status: o.status,
    fillPrice: o.fillPrice ? Number(o.fillPrice) : null,
    note: o.note,
    createdAt: o.createdAt.toISOString(),
    doneAt: o.doneAt?.toISOString() ?? null,
  }));
}

/** Every execution (IN and OUT deals), newest first: the complete trading history. */
export async function dealHistory(userId: string, opts: { page?: number; pageSize?: number } = {}) {
  const pageSize = Math.min(200, opts.pageSize ?? 50);
  const page = Math.max(1, opts.page ?? 1);
  const deals = await db.simDeal.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: pageSize + 1,
    skip: (page - 1) * pageSize,
    include: { instrument: { select: { digits: true } } },
  });
  return {
    rows: deals.slice(0, pageSize).map((d) => ({
      id: d.id,
      positionId: d.positionId,
      symbol: d.symbol,
      digits: d.instrument.digits,
      side: d.side,
      entry: d.entry,
      lots: Number(d.lots),
      price: Number(d.price),
      notionalUsd: Number(d.notionalUsd),
      commissionUsd: Number(d.commissionUsd),
      profitUsd: Number(d.profitUsd),
      reason: d.reason,
      createdAt: d.createdAt.toISOString(),
    })),
    hasNext: deals.length > pageSize,
    page,
  };
}

export type PeriodRow = {
  period: string;
  net: number;
  profit: number;
  commission: number;
  closes: number;
  volume: number;
};

async function byPeriod(userId: string, unit: "day" | "week" | "month", since: Date): Promise<PeriodRow[]> {
  const rows = await db.$queryRaw<
    { period: Date; profit: number; commission: number; closes: number; volume: number }[]
  >`
    SELECT date_trunc(${unit}, created_at) AS period,
           COALESCE(sum(profit_usd), 0)::float AS profit,
           COALESCE(sum(commission_usd), 0)::float AS commission,
           (count(*) FILTER (WHERE entry = 'OUT'))::int AS closes,
           COALESCE(sum(notional_usd) FILTER (WHERE entry = 'IN'), 0)::float AS volume
    FROM sim_deals
    WHERE user_id = ${userId} AND created_at >= ${since}
    GROUP BY 1 ORDER BY 1 DESC`;
  return rows.map((r) => ({
    period: r.period.toISOString(),
    profit: round2(r.profit),
    commission: round2(r.commission),
    net: round2(r.profit - r.commission),
    closes: r.closes,
    volume: round2(r.volume),
  }));
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/** Realised performance (profit/loss net of commission) per day, week and month. */
export async function performance(userId: string) {
  const now = Date.now();
  const [daily, weekly, monthly] = await Promise.all([
    byPeriod(userId, "day", new Date(now - 30 * 86_400_000)),
    byPeriod(userId, "week", new Date(now - 12 * 7 * 86_400_000)),
    byPeriod(userId, "month", new Date(now - 366 * 86_400_000)),
  ]);
  return { daily, weekly, monthly };
}

export async function totals(userId: string) {
  const [row] = await db.$queryRaw<
    {
      volume: number;
      lots: number;
      opened: number;
      closes: number;
      profit: number;
      commission: number;
      wins: number;
      losses: number;
    }[]
  >`
    SELECT COALESCE(sum(notional_usd) FILTER (WHERE entry = 'IN'), 0)::float AS volume,
           COALESCE(sum(lots) FILTER (WHERE entry = 'IN'), 0)::float AS lots,
           (count(*) FILTER (WHERE entry = 'IN'))::int AS opened,
           (count(*) FILTER (WHERE entry = 'OUT'))::int AS closes,
           COALESCE(sum(profit_usd), 0)::float AS profit,
           COALESCE(sum(commission_usd), 0)::float AS commission,
           (count(*) FILTER (WHERE entry = 'OUT' AND profit_usd > 0))::int AS wins,
           (count(*) FILTER (WHERE entry = 'OUT' AND profit_usd < 0))::int AS losses
    FROM sim_deals WHERE user_id = ${userId}`;
  return {
    volumeUsd: round2(row.volume),
    lots: row.lots,
    opened: row.opened,
    closes: row.closes,
    realizedGross: round2(row.profit),
    commissions: round2(row.commission),
    realizedNet: round2(row.profit - row.commission),
    wins: row.wins,
    losses: row.losses,
  };
}

// ---------------------------------------------------------------------------
// Statement
// ---------------------------------------------------------------------------

export type StatementLine = {
  at: string;
  kind: "Credit" | "Debit" | "Commission" | "Profit" | "Loss";
  description: string;
  amount: number;
  balance: number;
  reference: string;
};

/** Balance movements of the simulated account between two dates, with opening and closing balance. */
export async function statement(accountId: string, from: Date, to: Date) {
  const la = await db.ledgerAccount.findUnique({
    where: { accountId_assetCode: { accountId, assetCode: SIM_ASSET } },
    select: { id: true },
  });
  if (!la) return { opening: 0, closing: 0, lines: [] as StatementLine[] };
  const [before, postings] = await Promise.all([
    db.posting.findFirst({
      where: { ledgerAccountId: la.id, createdAt: { lt: from } },
      orderBy: { createdAt: "desc" },
      select: { balanceAfter: true },
    }),
    db.posting.findMany({
      where: { ledgerAccountId: la.id, createdAt: { gte: from, lt: to } },
      orderBy: { createdAt: "asc" },
      include: { entry: { select: { id: true, type: true, description: true, metadata: true } } },
      take: 5_000,
    }),
  ]);
  const opening = before ? Number(before.balanceAfter) : 0;
  const lines: StatementLine[] = postings.map((p) => {
    const amount = Number(p.amount);
    const meta = (p.entry.metadata ?? {}) as Record<string, unknown>;
    const kind: StatementLine["kind"] =
      p.entry.type === "ADJUSTMENT"
        ? amount >= 0
          ? "Credit"
          : "Debit"
        : meta.kind === "commission"
          ? "Commission"
          : amount >= 0
            ? "Profit"
            : "Loss";
    return {
      at: p.createdAt.toISOString(),
      kind,
      description: p.entry.description,
      amount,
      balance: Number(p.balanceAfter),
      reference: p.entry.id,
    };
  });
  return { opening, closing: lines.length ? lines[lines.length - 1].balance : opening, lines };
}

const csvCell = (v: string | number) => {
  const s = String(v);
  // Neutralise spreadsheet formulas and quote everything.
  const safe = /^[=+\-@\t\r]/.test(s) && typeof v === "string" ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

export function statementCsv(
  name: string,
  from: Date,
  to: Date,
  st: Awaited<ReturnType<typeof statement>>,
  trades: ClosedTrade[],
): string {
  const lines: string[] = [];
  const row = (...cells: (string | number)[]) => lines.push(cells.map(csvCell).join(","));
  row("Trade In Orbit - SIMULATED trading account statement (simulated money, not real funds)");
  row("Account holder", name);
  row("Period (UTC)", from.toISOString().slice(0, 10), new Date(to.getTime() - 1).toISOString().slice(0, 10));
  row("Opening balance (simulated USD)", st.opening.toFixed(2));
  row("Closing balance (simulated USD)", st.closing.toFixed(2));
  lines.push("");
  row("Date (UTC)", "Type", "Description", "Amount (simulated USD)", "Balance (simulated USD)", "Reference");
  for (const l of st.lines)
    row(
      l.at.replace("T", " ").slice(0, 19),
      l.kind,
      l.description,
      l.amount.toFixed(2),
      l.balance.toFixed(2),
      l.reference,
    );
  lines.push("");
  row("Closed trades");
  row(
    "Closed (UTC)",
    "Opened (UTC)",
    "Symbol",
    "Direction",
    "Lots",
    "Open price",
    "Close price",
    "Reason",
    "Profit/loss (simulated USD)",
  );
  for (const t of trades)
    row(
      t.closedAt.replace("T", " ").slice(0, 19),
      t.openedAt.replace("T", " ").slice(0, 19),
      t.symbol,
      t.side,
      t.lots,
      t.openPrice.toFixed(t.digits),
      t.closePrice.toFixed(t.digits),
      t.reason === "ADMIN" ? "Closed by Trade In Orbit" : (t.reason ?? "").replace("_", " "),
      t.profitUsd.toFixed(2),
    );
  return lines.join("\r\n") + "\r\n";
}

/** Closed trades in a date range (for statements). */
export async function closedTradesBetween(userId: string, from: Date, to: Date) {
  const deals = await db.simDeal.findMany({
    where: { userId, entry: "OUT", createdAt: { gte: from, lt: to } },
    orderBy: { createdAt: "asc" },
    take: 5_000,
    include: { position: true, instrument: { select: { digits: true } } },
  });
  return deals.map<ClosedTrade>((d) => ({
    dealId: d.id,
    positionId: d.positionId,
    symbol: d.symbol,
    digits: d.instrument.digits,
    side: d.position.side,
    lots: Number(d.lots),
    openPrice: Number(d.position.openPrice),
    closePrice: Number(d.price),
    openedAt: d.position.openedAt.toISOString(),
    closedAt: d.createdAt.toISOString(),
    reason: d.reason,
    profitUsd: Number(d.profitUsd),
    commissionUsd: Number(d.position.commissionUsd) * (Number(d.lots) / Number(d.position.initialLots)),
    partial: Number(d.lots) < Number(d.position.initialLots),
  }));
}
