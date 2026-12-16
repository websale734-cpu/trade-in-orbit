import Link from "next/link";
import { can, requirePermission } from "@/server/admin/rbac";
import { tradingAccountsPage } from "@/server/sim/admin";
import { adminInput } from "@/components/admin/styles";
import { cn } from "@/lib/utils";

export const metadata = { title: "Accounts" };

const usd = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const tone = (n: number) => (n > 0 ? "text-up" : n < 0 ? "text-down" : "");
const STATUS_TONE = { ENABLED: "text-up", CLOSE_ONLY: "text-warn", DISABLED: "text-down" } as const;

export default async function AdminTradingAccounts({ searchParams }: PageProps<"/admin/trading/accounts">) {
  const { user: staff } = await requirePermission("trading.view");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const page = Math.max(1, Math.min(1000, Number.parseInt(typeof sp.page === "string" ? sp.page : "") || 1));
  const { rows, hasNext } = await tradingAccountsPage({ q, page });
  const qs = (p: number) => `/admin/trading/accounts?${new URLSearchParams({ ...(q ? { q } : {}), page: String(p) })}`;

  return (
    <div className="space-y-4">
      <form className="flex max-w-md gap-2">
        <input name="q" defaultValue={q} placeholder="Search name or email" className={adminInput} />
        <button className="h-10 rounded-lg bg-surface-strong px-4 text-sm font-semibold">Search</button>
      </form>
      <div className="glass overflow-x-auto rounded-2xl">
        <table className="w-full min-w-[960px] text-sm" data-testid="admin-trading-accounts">
          <thead className="text-left text-xs text-subtle uppercase">
            <tr className="border-b border-line">
              <th className="px-4 py-3 font-medium">Customer</th>
              <th className="px-4 py-3 font-medium">Permission</th>
              <th className="px-4 py-3 text-right font-medium">Balance</th>
              <th className="px-4 py-3 text-right font-medium">Equity</th>
              <th className="px-4 py-3 text-right font-medium">Used margin</th>
              <th className="px-4 py-3 text-right font-medium">Free margin</th>
              <th className="px-4 py-3 text-right font-medium">Open / pending</th>
              <th className="px-4 py-3 text-right font-medium">Volume</th>
              <th className="px-4 py-3 text-right font-medium">Realised P&amp;L</th>
              <th className="px-4 py-3 text-right font-medium">Unrealised</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.length === 0 && (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-muted">
                  No simulated trading accounts{q ? " match your search" : " yet"}.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="px-4 py-3">
                  <Link href={`/admin/users/${r.user.id}#trading`} className="font-medium hover:underline">
                    {r.user.name}
                  </Link>
                  <span className="block text-xs text-muted">{r.user.email}</span>
                </td>
                <td className={cn("px-4 py-3 text-xs font-semibold", STATUS_TONE[r.status])}>
                  {r.status.replace("_", " ")}
                </td>
                <td className="tabular px-4 py-3 text-right">{usd(r.metrics.balance)}</td>
                <td className="tabular px-4 py-3 text-right">{usd(r.metrics.equity)}</td>
                <td className="tabular px-4 py-3 text-right">{usd(r.metrics.usedMargin)}</td>
                <td className={cn("tabular px-4 py-3 text-right", r.metrics.freeMargin < 0 && "text-down")}>
                  {usd(r.metrics.freeMargin)}
                </td>
                <td className="tabular px-4 py-3 text-right">
                  <Link href={`/admin/trading/positions?user=${r.user.id}`} className="hover:underline">
                    {r.metrics.openPositions}
                  </Link>{" "}
                  / {r.pendingOrders}
                </td>
                <td className="tabular px-4 py-3 text-right">{usd(r.volumeUsd)}</td>
                <td className={cn("tabular px-4 py-3 text-right", tone(r.realizedNet))}>{usd(r.realizedNet)}</td>
                <td className={cn("tabular px-4 py-3 text-right", tone(r.metrics.unrealized))}>
                  {usd(r.metrics.unrealized)}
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
        {hasNext && (
          <Link href={qs(page + 1)} className="rounded-full border border-line px-3 py-1.5">
            Older →
          </Link>
        )}
      </div>
      <p className="text-xs text-subtle">
        {can(staff, "trading.manage") ? (
          <>
            To set a balance, close positions or change trading permission, use{" "}
            <Link href="/admin/trading-accounts" className="underline">
              Account management
            </Link>
            .
          </>
        ) : (
          "Balances and permissions are managed by administrators."
        )}
      </p>
    </div>
  );
}
