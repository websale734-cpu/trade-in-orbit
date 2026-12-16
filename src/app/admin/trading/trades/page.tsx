import Link from "next/link";
import { requirePermission } from "@/server/admin/rbac";
import { db } from "@/server/db";
import { LocalTime } from "@/components/ui/local-time";
import { cn } from "@/lib/utils";

export const metadata = { title: "Closed trades" };

const PAGE = 50;
const usd = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const tone = (n: number) => (n > 0 ? "text-up" : n < 0 ? "text-down" : "");

/** Closed (and partially closed) simulated trades across customers (read-only). */
export default async function AdminClosedTrades({ searchParams }: PageProps<"/admin/trading/trades">) {
  await requirePermission("trading.view");
  const sp = await searchParams;
  const userId = typeof sp.user === "string" ? sp.user : undefined;
  const page = Math.max(1, Math.min(1000, Number.parseInt(typeof sp.page === "string" ? sp.page : "") || 1));
  const deals = await db.simDeal.findMany({
    where: { entry: "OUT", ...(userId ? { userId } : {}) },
    orderBy: { createdAt: "desc" },
    take: PAGE + 1,
    skip: (page - 1) * PAGE,
    include: {
      position: true,
      instrument: { select: { digits: true } },
      user: { select: { id: true, name: true, email: true } },
    },
  });
  const rows = deals.slice(0, PAGE);
  const qs = (p: number) =>
    `/admin/trading/trades?${new URLSearchParams({ ...(userId ? { user: userId } : {}), page: String(p) })}`;

  return (
    <div className="space-y-4">
      <div className="glass overflow-x-auto rounded-2xl">
        <table className="w-full min-w-[1000px] text-sm" data-testid="admin-closed-trades">
          <thead className="text-left text-xs text-subtle uppercase">
            <tr className="border-b border-line">
              <th className="px-4 py-3 font-medium">Customer</th>
              <th className="px-4 py-3 font-medium">Trade</th>
              <th className="px-4 py-3 text-right font-medium">Lots</th>
              <th className="px-4 py-3 text-right font-medium">Entry → close</th>
              <th className="px-4 py-3 font-medium">Reason</th>
              <th className="px-4 py-3 font-medium">Opened</th>
              <th className="px-4 py-3 font-medium">Closed</th>
              <th className="px-4 py-3 text-right font-medium">Result</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-muted">
                  No closed trades yet.
                </td>
              </tr>
            )}
            {rows.map((d) => (
              <tr key={d.id}>
                <td className="px-4 py-3">
                  <Link href={`/admin/users/${d.user.id}#trading`} className="font-medium hover:underline">
                    {d.user.name}
                  </Link>
                  <span className="block text-xs text-muted">{d.user.email}</span>
                </td>
                <td className="px-4 py-3">
                  <span className={cn("mr-2 text-xs font-bold", d.position.side === "BUY" ? "text-up" : "text-down")}>
                    {d.position.side}
                  </span>
                  {d.symbol}
                </td>
                <td className="tabular px-4 py-3 text-right">
                  {Number(d.lots)}
                  {Number(d.lots) < Number(d.position.initialLots) && (
                    <span className="block text-xs text-muted">partial</span>
                  )}
                </td>
                <td className="tabular px-4 py-3 text-right">
                  {Number(d.position.openPrice).toFixed(d.instrument.digits)} →{" "}
                  {Number(d.price).toFixed(d.instrument.digits)}
                </td>
                <td className="px-4 py-3 text-xs">{d.reason?.replace("_", " ").toLowerCase()}</td>
                <td className="px-4 py-3 text-xs">
                  <LocalTime date={d.position.openedAt.toISOString()} />
                </td>
                <td className="px-4 py-3 text-xs">
                  <LocalTime date={d.createdAt.toISOString()} />
                </td>
                <td className={cn("tabular px-4 py-3 text-right font-medium", tone(Number(d.profitUsd)))}>
                  {usd(Number(d.profitUsd))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex gap-2 text-sm">
        {page > 1 && (
          <Link href={qs(page - 1)} className="rounded-full border border-line px-3 py-1.5">
            ← Newer
          </Link>
        )}
        {deals.length > PAGE && (
          <Link href={qs(page + 1)} className="rounded-full border border-line px-3 py-1.5">
            Older →
          </Link>
        )}
      </div>
    </div>
  );
}
