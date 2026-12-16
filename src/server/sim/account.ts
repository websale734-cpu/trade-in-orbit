import "server-only";
import { db } from "../db";
import { closeSidePrice, profitUsd } from "@/lib/sim/calc";
import { D, SIM_ASSET, quotesWithConversion, rateFor, type Dec, type PricedQuote } from "./core";
import type { Instrument, Prisma, SimPosition, TradingAccount } from "@/generated/prisma/client";

/**
 * Live account metrics (MetaTrader definitions), all in simulated USD:
 *   balance      = settled simulated money (admin credits/debits, realised P&L, commissions)
 *   equity       = balance + floating (unrealised) P&L of open positions
 *   used margin  = sum of margin held by open positions
 *   free margin  = equity - used margin   (what new positions can use)
 *   available    = balance - used margin  (settled money not tied up as margin)
 *   margin level = equity / used margin x 100%
 */

export type PositionView = {
  id: string;
  symbol: string;
  side: "BUY" | "SELL";
  lots: number;
  initialLots: number;
  openPrice: number;
  currentPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  trailingPoints: number | null;
  openedAt: string;
  expiresAt: string | null;
  marginUsd: number;
  commissionUsd: number;
  notionalUsd: number;
  /** Floating P&L (null when no price is available to value it). */
  pnlUsd: number | null;
  realizedPnlUsd: number;
  priceStatus: PricedQuote["status"];
};

export type AccountMetrics = {
  balance: number;
  equity: number;
  usedMargin: number;
  freeMargin: number;
  available: number;
  marginLevel: number | null;
  unrealized: number;
  openPositions: number;
};

export async function simBalance(client: Prisma.TransactionClient | typeof db, accountId: string): Promise<Dec> {
  const la = await client.ledgerAccount.findUnique({
    where: { accountId_assetCode: { accountId, assetCode: SIM_ASSET } },
    select: { balance: true },
  });
  return la?.balance ?? new D(0);
}

/** Value open positions at the given quotes. */
export function valuePositions(
  positions: (SimPosition & { instrument: Instrument })[],
  quotes: Map<string, PricedQuote>,
): PositionView[] {
  return positions.map((p) => {
    const q = quotes.get(p.symbol);
    const priced = q && q.status !== "unavailable" ? q : null;
    const current = priced ? closeSidePrice(p.side, priced) : p.lastPrice ? Number(p.lastPrice) : null;
    const rate = rateFor(p.instrument, quotes);
    const lots = Number(p.lots);
    const pnl =
      current !== null && rate !== null
        ? profitUsd(p.side, lots, Number(p.contractSize), Number(p.openPrice), current, rate)
        : null;
    return {
      id: p.id,
      symbol: p.symbol,
      side: p.side,
      lots,
      initialLots: Number(p.initialLots),
      openPrice: Number(p.openPrice),
      currentPrice: current,
      stopLoss: p.stopLoss ? Number(p.stopLoss) : null,
      takeProfit: p.takeProfit ? Number(p.takeProfit) : null,
      trailingPoints: p.trailingPoints,
      openedAt: p.openedAt.toISOString(),
      expiresAt: p.expiresAt?.toISOString() ?? null,
      marginUsd: Number(p.marginUsd),
      commissionUsd: Number(p.commissionUsd),
      notionalUsd: Number(p.contractSize) * lots * Number(p.openPrice) * (rate ?? 1),
      pnlUsd: pnl === null ? null : Math.round(pnl * 100) / 100,
      realizedPnlUsd: Number(p.realizedPnl),
      priceStatus: q?.status ?? "unavailable",
    };
  });
}

export function metricsFrom(balance: number, views: PositionView[]): AccountMetrics {
  const unrealized = Math.round(views.reduce((s, v) => s + (v.pnlUsd ?? 0), 0) * 100) / 100;
  const usedMargin = Math.round(views.reduce((s, v) => s + v.marginUsd, 0) * 100) / 100;
  const equity = Math.round((balance + unrealized) * 100) / 100;
  return {
    balance,
    equity,
    usedMargin,
    freeMargin: Math.round((equity - usedMargin) * 100) / 100,
    available: Math.round((balance - usedMargin) * 100) / 100,
    marginLevel: usedMargin > 0 ? Math.round((equity / usedMargin) * 10_000) / 100 : null,
    unrealized,
    openPositions: views.length,
  };
}

/** Full snapshot of one trading account at current prices. */
export async function accountSnapshot(ta: TradingAccount, extraSymbols: string[] = [], priority: string[] = []) {
  const [balance, positions] = await Promise.all([
    simBalance(db, ta.accountId),
    db.simPosition.findMany({
      where: { tradingAccountId: ta.id, status: "OPEN" },
      include: { instrument: true },
      orderBy: { openedAt: "desc" },
    }),
  ]);
  const symbols = [...new Set([...positions.map((p) => p.symbol), ...extraSymbols])];
  const { instruments, quotes } = await quotesWithConversion(symbols, {
    priority: [...new Set([...positions.map((p) => p.symbol), ...priority])],
  });
  const views = valuePositions(positions, quotes);
  return { instruments, quotes, positions: views, metrics: metricsFrom(Number(balance), views) };
}
