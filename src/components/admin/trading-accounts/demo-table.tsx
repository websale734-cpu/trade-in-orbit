"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";
import { useAdminMetrics, usd, tone, levelText, type AdminLive } from "./use-admin-metrics";

type Row = { user: { id: string; name: string; email: string; status: string } };

const STATUS_TONE: Record<string, string> = { ENABLED: "text-up", CLOSE_ONLY: "text-warn", DISABLED: "text-down" };

/** Demo (simulated) trading accounts with figures that refresh every few seconds. */
export function DemoAccountsTable({ rows, initial }: { rows: Row[]; initial: AdminLive }) {
  const { data, error } = useAdminMetrics(initial, { users: rows.map((r) => r.user.id) });
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-2 text-xs text-subtle" aria-live="polite">
        <span className={cn("inline-block h-2 w-2 rounded-full", error ? "bg-warn" : "bg-up")} />
        {error ? (
          `Live update paused: ${error}`
        ) : (
          <>
            Live figures at market prices · updated {/* Server and browser format the time in different time zones. */}
            <span suppressHydrationWarning>{new Date(data.at).toLocaleTimeString()}</span>
          </>
        )}
      </p>
      <div className="glass overflow-x-auto rounded-2xl">
        <table className="w-full min-w-[1080px] text-sm" data-testid="demo-accounts">
          <thead className="text-left text-xs text-subtle uppercase">
            <tr className="border-b border-line">
              <th className="px-4 py-3 font-medium">Customer</th>
              <th className="px-4 py-3 font-medium">Trading</th>
              <th className="px-4 py-3 text-right font-medium">Balance</th>
              <th className="px-4 py-3 text-right font-medium">Equity</th>
              <th className="px-4 py-3 text-right font-medium">Floating P/L</th>
              <th className="px-4 py-3 text-right font-medium">Used margin</th>
              <th className="px-4 py-3 text-right font-medium">Free margin</th>
              <th className="px-4 py-3 text-right font-medium">Margin level</th>
              <th className="px-4 py-3 text-right font-medium">Open</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.length === 0 && (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-muted">
                  No customers match.
                </td>
              </tr>
            )}
            {rows.map((r) => {
              const m = data.metrics[r.user.id];
              return (
                <tr key={r.user.id} data-testid={`demo-row-${r.user.id}`}>
                  <td className="px-4 py-3">
                    <span className="font-medium">{r.user.name}</span>
                    <span className="block text-xs text-muted">{r.user.email}</span>
                  </td>
                  <td
                    className={cn("px-4 py-3 text-xs font-semibold", m?.status ? STATUS_TONE[m.status] : "text-muted")}
                  >
                    {m?.status ? m.status.replace("_", " ") : "No account yet"}
                  </td>
                  <td className="tabular px-4 py-3 text-right" data-field="balance">
                    {m ? usd(m.balance) : "—"}
                  </td>
                  <td className="tabular px-4 py-3 text-right" data-field="equity">
                    {m ? usd(m.equity) : "—"}
                  </td>
                  <td className={cn("tabular px-4 py-3 text-right", m && tone(m.unrealized))} data-field="floating">
                    {m ? usd(m.unrealized) : "—"}
                  </td>
                  <td className="tabular px-4 py-3 text-right">{m ? usd(m.usedMargin) : "—"}</td>
                  <td className={cn("tabular px-4 py-3 text-right", m && m.freeMargin < 0 && "text-down")}>
                    {m ? usd(m.freeMargin) : "—"}
                  </td>
                  <td className="tabular px-4 py-3 text-right">{m ? levelText(m.marginLevel) : "—"}</td>
                  <td className="tabular px-4 py-3 text-right">{m?.openPositions ?? 0}</td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/admin/trading-accounts/${r.user.id}`}
                      className="rounded-lg bg-surface-strong px-3 py-1.5 text-xs font-semibold hover:text-fg"
                    >
                      Manage
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
