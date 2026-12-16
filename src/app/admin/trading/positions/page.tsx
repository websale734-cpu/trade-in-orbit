import Link from "next/link";
import { requirePermission } from "@/server/admin/rbac";
import { db } from "@/server/db";
import { allInstruments, pricedQuotes } from "@/server/sim/core";
import { valuePositions } from "@/server/sim/account";
import { LocalTime } from "@/components/ui/local-time";
import { cn } from "@/lib/utils";

export const metadata = { title: "Open positions" };

const usd = (n: number | null) =>
  n === null
    ? "—"
    : `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const tone = (n: number | null) => (n === null ? "" : n > 0 ? "text-up" : n < 0 ? "text-down" : "");

/** Every customer's open simulated positions at current prices (read-only). */
export default async function AdminOpenPositions({ searchParams }: PageProps<"/admin/trading/positions">) {
  await requirePermission("trading.view");
  const sp = await searchParams;
  const userId = typeof sp.user === "string" ? sp.user : undefined;
  const positions = await db.simPosition.findMany({
    where: { status: "OPEN", ...(userId ? { userId } : {}) },
    include: { instrument: true, user: { select: { id: true, name: true, email: true } } },
    orderBy: { openedAt: "desc" },
    take: 500,
  });
  const all = await allInstruments();
  const symbols = new Set(positions.map((p) => p.symbol));
  const quotes = symbols.size
    ? await pricedQuotes(
        all.filter((i) => symbols.has(i.symbol) || ["USDJPY", "USDCHF", "USDCAD", "GBPUSD"].includes(i.symbol)),
      )
    : new Map();
  const views = new Map(valuePositions(positions, quotes).map((v) => [v.id, v]));
  const total = [...views.values()].reduce((s, v) => s + (v.pnlUsd ?? 0), 0);

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        {positions.length} open position{positions.length === 1 ? "" : "s"}
        {userId ? " for this customer" : ""} · floating P&amp;L{" "}
        <span className={tone(total)}>{usd(Math.round(total * 100) / 100)}</span>
        {userId && (
          <>
            {" "}
            ·{" "}
            <Link href="/admin/trading/positions" className="hover:underline">
              show all
            </Link>
          </>
        )}
      </p>
      <div className="glass overflow-x-auto rounded-2xl">
        <table className="w-full min-w-[1100px] text-sm" data-testid="admin-open-positions">
          <thead className="text-left text-xs text-subtle uppercase">
            <tr className="border-b border-line">
              <th className="px-4 py-3 font-medium">Customer</th>
              <th className="px-4 py-3 font-medium">Instrument</th>
              <th className="px-4 py-3 text-right font-medium">Lots</th>
              <th className="px-4 py-3 text-right font-medium">Entry</th>
              <th className="px-4 py-3 text-right font-medium">Current</th>
              <th className="px-4 py-3 text-right font-medium">SL / TP</th>
              <th className="px-4 py-3 text-right font-medium">Margin</th>
              <th className="px-4 py-3 font-medium">Opened</th>
              <th className="px-4 py-3 font-medium">Expires</th>
              <th className="px-4 py-3 text-right font-medium">P&amp;L</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {positions.length === 0 && (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-muted">
                  No open positions.
                </td>
              </tr>
            )}
            {positions.map((p) => {
              const v = views.get(p.id)!;
              const d = p.instrument.digits;
              return (
                <tr key={p.id}>
                  <td className="px-4 py-3">
                    <Link href={`/admin/users/${p.user.id}#trading`} className="font-medium hover:underline">
                      {p.user.name}
                    </Link>
                    <span className="block text-xs text-muted">{p.user.email}</span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={cn("mr-2 text-xs font-bold", p.side === "BUY" ? "text-up" : "text-down")}>
                      {p.side}
                    </span>
                    {p.symbol}
                  </td>
                  <td className="tabular px-4 py-3 text-right">{Number(p.lots)}</td>
                  <td className="tabular px-4 py-3 text-right">{Number(p.openPrice).toFixed(d)}</td>
                  <td className="tabular px-4 py-3 text-right">
                    {v.currentPrice?.toFixed(d) ?? "—"}
                    {v.priceStatus !== "live" && <span className="block text-xs text-warn">{v.priceStatus}</span>}
                  </td>
                  <td className="tabular px-4 py-3 text-right text-xs">
                    {p.stopLoss ? Number(p.stopLoss).toFixed(d) : "—"} /{" "}
                    {p.takeProfit ? Number(p.takeProfit).toFixed(d) : "—"}
                    {p.trailingPoints ? (
                      <span className="block text-muted">trailing {p.trailingPoints} pts</span>
                    ) : null}
                  </td>
                  <td className="tabular px-4 py-3 text-right">{usd(Number(p.marginUsd))}</td>
                  <td className="px-4 py-3 text-xs">
                    <LocalTime date={p.openedAt.toISOString()} />
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {p.expiresAt ? <LocalTime date={p.expiresAt.toISOString()} /> : "—"}
                  </td>
                  <td className={cn("tabular px-4 py-3 text-right font-medium", tone(v.pnlUsd))}>{usd(v.pnlUsd)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
