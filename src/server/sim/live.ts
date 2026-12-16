import "server-only";
import { db } from "../db";
import { getSession } from "../auth/session";
import { nextOnboardingStep } from "../auth/dal";
import { rateLimit } from "../rate-limit";
import { metricsFrom, simBalance, valuePositions, type AccountMetrics, type PositionView } from "./account";
import {
  SIM_ASSET,
  allInstruments,
  ensureTradingAccount,
  pricedQuotes,
  tradingSettings,
  type PricedQuote,
} from "./core";
import type { SimOrderType, TradingAccountStatus } from "@/generated/prisma/client";

/** Signed-in, fully onboarded customer for the trading API routes (JSON errors, no redirects). */
export async function apiUser(limitKey: string, limit: number) {
  const session = await getSession();
  if (!session || nextOnboardingStep(session.user))
    return { error: Response.json({ error: "Please sign in again." }, { status: 401 }) } as const;
  const rl = await rateLimit(`trading:${limitKey}:${session.userId}`, limit, 60);
  if (!rl.ok)
    return {
      error: Response.json(
        { error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } },
      ),
    } as const;
  return { user: session.user } as const;
}

export type LiveQuote = Pick<
  PricedQuote,
  "symbol" | "bid" | "ask" | "changePct" | "status" | "tradable" | "reason" | "providerTime" | "fetchedAt" | "source"
>;

export type PendingOrderView = {
  id: string;
  symbol: string;
  type: SimOrderType;
  lots: number;
  price: number;
  stopLoss: number | null;
  takeProfit: number | null;
  trailingPoints: number | null;
  durationSec: number | null;
  expiresAt: string | null;
  createdAt: string;
};

export type LiveState = {
  serverTime: number;
  quotes: LiveQuote[];
  metrics: AccountMetrics;
  positions: PositionView[];
  orders: PendingOrderView[];
  accountStatus: TradingAccountStatus;
  tradingEnabled: boolean;
};

const toLive = (q: PricedQuote): LiveQuote => ({
  symbol: q.symbol,
  bid: q.bid,
  ask: q.ask,
  changePct: q.changePct,
  status: q.status,
  tradable: q.tradable,
  reason: q.reason,
  providerTime: q.providerTime,
  fetchedAt: q.fetchedAt,
  source: q.source,
});

/** Everything the terminal needs on each poll: quotes, account metrics, positions and orders. */
export async function liveState(userId: string, focus: string | null): Promise<LiveState> {
  const [ta, settings, instruments] = await Promise.all([
    ensureTradingAccount(userId),
    tradingSettings(),
    allInstruments(),
  ]);
  const [balance, open, orders] = await Promise.all([
    simBalance(db, ta.accountId),
    db.simPosition.findMany({
      where: { tradingAccountId: ta.id, status: "OPEN" },
      include: { instrument: true },
      orderBy: { openedAt: "desc" },
    }),
    db.simOrder.findMany({ where: { tradingAccountId: ta.id, status: "PENDING" }, orderBy: { createdAt: "desc" } }),
  ]);
  // One price fetch for the market watch, open positions and currency conversion;
  // the focused symbol and open positions are refreshed first.
  const held = new Set(open.map((p) => p.symbol));
  const list = instruments.filter((i) => i.enabled || held.has(i.symbol));
  const quotes = await pricedQuotes(list, {
    priority: [...new Set([...(focus ? [focus] : []), ...held])],
  });
  const positions = valuePositions(open, quotes);
  return {
    serverTime: Date.now(),
    quotes: [...quotes.values()].filter((q) => list.find((i) => i.symbol === q.symbol)?.enabled).map(toLive),
    metrics: metricsFrom(Number(balance), positions),
    positions,
    orders: orders.map((o) => ({
      id: o.id,
      symbol: o.symbol,
      type: o.type,
      lots: Number(o.lots),
      price: Number(o.price),
      stopLoss: o.stopLoss ? Number(o.stopLoss) : null,
      takeProfit: o.takeProfit ? Number(o.takeProfit) : null,
      trailingPoints: o.trailingPoints,
      durationSec: o.durationSec,
      expiresAt: o.expiresAt?.toISOString() ?? null,
      createdAt: o.createdAt.toISOString(),
    })),
    accountStatus: ta.status,
    tradingEnabled: settings.enabled,
  };
}

/**
 * A cheap fingerprint of everything on the customer's Account & Statements page
 * that changes without a price move: the latest balance movement (trades,
 * admin credits/debits, corrections), open positions, activity corrections and
 * the account's settings. The page polls it and re-renders when it changes, so
 * changes made in Admin -> Account management show without a manual refresh.
 */
export async function accountVersion(userId: string) {
  const ta = await db.tradingAccount.findUnique({
    where: { userId },
    select: { id: true, accountId: true, status: true, updatedAt: true },
  });
  if (!ta) return { v: "none", open: 0 };
  const [last, open, corr] = await Promise.all([
    db.posting.findFirst({
      where: { ledgerAccount: { accountId: ta.accountId, assetCode: SIM_ASSET } },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    }),
    db.simPosition.count({ where: { tradingAccountId: ta.id, status: "OPEN" } }),
    db.simActivityCorrection.findFirst({ where: { userId }, orderBy: { createdAt: "desc" }, select: { id: true } }),
  ]);
  return { v: [last?.id ?? "-", open, corr?.id ?? "-", ta.status, ta.updatedAt.getTime()].join(":"), open };
}
