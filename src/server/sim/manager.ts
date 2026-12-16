import "server-only";
import { db } from "../db";
import { getMarketSnapshot } from "@/lib/market/coingecko";
import { SIM_ASSET, quotesWithConversion, type PricedQuote } from "./core";
import { metricsFrom, valuePositions, type AccountMetrics, type PositionView } from "./account";
import type { Prisma, TradingAccountStatus } from "@/generated/prisma/client";

/**
 * Admin -> Trading accounts: every customer's trading accounts in one place.
 *
 * - Demo = the customer's SIMULATED trading account (simulated USD). Balance is
 *   editable (recorded as an admin credit/debit); equity, floating P/L, used and
 *   free margin and margin level are always calculated from the balance and the
 *   open positions at live market prices (see account.ts), never stored.
 * - Live = the customer's real-money accounts (crypto wallets, no margin). Shown
 *   read-only from the ledger; real balances change only through recorded
 *   transactions and audited ledger adjustments on the customer's user page.
 */

const PAGE_SIZE = 25;

export type DemoMetrics = AccountMetrics & { status: TradingAccountStatus | null; hasAccount: boolean };

/** Live metrics for several customers' simulated accounts with one price fetch. */
export async function demoMetricsFor(
  userIds: string[],
  opts: { withPositions?: boolean } = {},
): Promise<{ metrics: Record<string, DemoMetrics>; positions: Record<string, PositionView[]>; at: number }> {
  const ids = [...new Set(userIds)].slice(0, 100);
  const tas = ids.length ? await db.tradingAccount.findMany({ where: { userId: { in: ids } } }) : [];
  const [balances, open] = await Promise.all([
    tas.length
      ? db.ledgerAccount.findMany({
          where: { accountId: { in: tas.map((t) => t.accountId) }, assetCode: SIM_ASSET },
          select: { accountId: true, balance: true },
        })
      : [],
    tas.length
      ? db.simPosition.findMany({
          where: { tradingAccountId: { in: tas.map((t) => t.id) }, status: "OPEN" },
          include: { instrument: true },
          orderBy: { openedAt: "desc" },
        })
      : [],
  ]);
  const symbols = [...new Set(open.map((p) => p.symbol))];
  const quotes: Map<string, PricedQuote> = symbols.length
    ? (await quotesWithConversion(symbols, { priority: symbols })).quotes
    : new Map();
  const metrics: Record<string, DemoMetrics> = {};
  const positions: Record<string, PositionView[]> = {};
  for (const id of ids) {
    const ta = tas.find((t) => t.userId === id);
    const bal = ta ? Number(balances.find((b) => b.accountId === ta.accountId)?.balance ?? 0) : 0;
    const views = ta
      ? valuePositions(
          open.filter((p) => p.tradingAccountId === ta.id),
          quotes,
        )
      : [];
    metrics[id] = { ...metricsFrom(bal, views), status: ta?.status ?? null, hasAccount: !!ta };
    if (opts.withPositions) positions[id] = views;
  }
  return { metrics, positions, at: Date.now() };
}

function customerWhere(q: string | undefined): Prisma.UserWhereInput {
  const s = q?.trim();
  return {
    role: "USER",
    ...(s
      ? {
          OR: [
            { email: { contains: s, mode: "insensitive" } },
            { name: { contains: s, mode: "insensitive" } },
            { id: s },
            { tradingAccount: { id: s } },
          ],
        }
      : {}),
  };
}

/** Demo tab: customers with (or, with `all`, also without) a simulated trading account. */
export async function demoAccountsPage(opts: { q?: string; page?: number; all?: boolean }) {
  const page = Math.max(1, opts.page ?? 1);
  const where: Prisma.UserWhereInput = {
    ...customerWhere(opts.q),
    ...(opts.all ? {} : { tradingAccount: { isNot: null } }),
  };
  const users = await db.user.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: PAGE_SIZE + 1,
    skip: (page - 1) * PAGE_SIZE,
    select: { id: true, name: true, email: true, status: true },
  });
  const list = users.slice(0, PAGE_SIZE);
  const { metrics, at } = await demoMetricsFor(list.map((u) => u.id));
  return { rows: list.map((u) => ({ user: u, metrics: metrics[u.id] })), hasNext: users.length > PAGE_SIZE, page, at };
}

export type LiveHolding = { assetCode: string; balance: number; valueUsd: number | null };

async function usdPrices() {
  const prices = new Map<string, number>([["USD", 1]]);
  const snap = await getMarketSnapshot().catch(() => null);
  for (const t of snap?.tickers ?? []) if (!prices.has(t.symbol)) prices.set(t.symbol, t.priceUsd);
  return prices;
}

/** Live tab: customers' real-money accounts (read-only), valued in USD where a price is known. */
export async function liveAccountsPage(opts: { q?: string; page?: number; all?: boolean }) {
  const page = Math.max(1, opts.page ?? 1);
  const realAccount = { archivedAt: null, type: { notIn: ["DEMO", "SIMULATED"] as ("DEMO" | "SIMULATED")[] } };
  const where: Prisma.UserWhereInput = {
    ...customerWhere(opts.q),
    ...(opts.all ? {} : { accounts: { some: { ...realAccount, ledgerAccounts: { some: { balance: { not: 0 } } } } } }),
  };
  const [users, prices] = await Promise.all([
    db.user.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: PAGE_SIZE + 1,
      skip: (page - 1) * PAGE_SIZE,
      select: {
        id: true,
        name: true,
        email: true,
        status: true,
        kycStatus: true,
        accounts: {
          where: realAccount,
          select: {
            id: true,
            name: true,
            ledgerAccounts: { where: { balance: { not: 0 } }, select: { assetCode: true, balance: true } },
          },
        },
      },
    }),
    usdPrices(),
  ]);
  const rows = users.slice(0, PAGE_SIZE).map((u) => {
    const byAsset = new Map<string, number>();
    for (const a of u.accounts)
      for (const l of a.ledgerAccounts) byAsset.set(l.assetCode, (byAsset.get(l.assetCode) ?? 0) + Number(l.balance));
    const holdings: LiveHolding[] = [...byAsset.entries()]
      .map(([assetCode, balance]) => ({
        assetCode,
        balance,
        valueUsd: prices.has(assetCode) ? balance * prices.get(assetCode)! : null,
      }))
      .sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
    return {
      user: { id: u.id, name: u.name, email: u.email, status: u.status, kycStatus: u.kycStatus },
      accounts: u.accounts.length,
      holdings,
      totalUsd: holdings.reduce((s, h) => s + (h.valueUsd ?? 0), 0),
      unpriced: holdings.filter((h) => h.valueUsd === null).map((h) => h.assetCode),
    };
  });
  return { rows, hasNext: users.length > PAGE_SIZE, page };
}

/** One customer's real-money accounts, per account and asset (read-only). */
export async function liveAccountsOf(userId: string) {
  const [accounts, prices] = await Promise.all([
    db.account.findMany({
      where: { userId, archivedAt: null, type: { notIn: ["DEMO", "SIMULATED"] } },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        name: true,
        type: true,
        ledgerAccounts: {
          where: { balance: { not: 0 } },
          select: { assetCode: true, balance: true },
          orderBy: { asset: { sortOrder: "asc" } },
        },
      },
    }),
    usdPrices(),
  ]);
  return accounts.map((a) => ({
    id: a.id,
    name: a.name,
    type: a.type,
    holdings: a.ledgerAccounts.map((l) => ({
      assetCode: l.assetCode,
      balance: Number(l.balance),
      valueUsd: prices.has(l.assetCode) ? Number(l.balance) * prices.get(l.assetCode)! : null,
    })),
  }));
}
