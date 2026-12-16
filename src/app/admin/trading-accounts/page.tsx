import Link from "next/link";
import { demoAccountsPage, liveAccountsPage } from "@/server/sim/manager";
import { adminInput } from "@/components/admin/styles";
import { DemoAccountsTable } from "@/components/admin/trading-accounts/demo-table";
import { AutoRefresh } from "@/components/admin/trading-accounts/auto-refresh";
import { cn } from "@/lib/utils";

export const metadata = { title: "All accounts" };

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qty = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 8 });

export default async function TradingAccountsPage({ searchParams }: PageProps<"/admin/trading-accounts">) {
  const sp = await searchParams;
  const tab = sp.tab === "live" ? "live" : "demo";
  const q = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const all = sp.show === "all";
  const page = Math.max(1, Math.min(1000, Number.parseInt(typeof sp.page === "string" ? sp.page : "") || 1));
  const href = (over: Record<string, string | null>) => {
    const p = new URLSearchParams({ tab, ...(q ? { q } : {}), ...(all ? { show: "all" } : {}), page: String(page) });
    for (const [k, v] of Object.entries(over)) {
      if (v === null) p.delete(k);
      else p.set(k, v);
    }
    return `/admin/trading-accounts?${p}`;
  };

  const demo = tab === "demo" ? await demoAccountsPage({ q, page, all }) : null;
  const live = tab === "live" ? await liveAccountsPage({ q, page, all }) : null;
  const hasNext = demo?.hasNext ?? live?.hasNext ?? false;

  return (
    <div className="space-y-4">
      <nav aria-label="Account type" className="flex flex-wrap gap-2">
        {(
          [
            ["demo", "Demo accounts", "simulated money"],
            ["live", "Live accounts", "real money"],
          ] as const
        ).map(([key, label, hint]) => (
          <Link
            key={key}
            href={href({ tab: key, page: "1", show: null })}
            aria-current={tab === key ? "page" : undefined}
            className={cn(
              "rounded-full border px-4 py-1.5 text-sm transition-colors",
              tab === key ? "border-accent/50 bg-surface-strong text-fg" : "border-line text-muted hover:text-fg",
            )}
          >
            {label} <span className="text-xs text-subtle">· {hint}</span>
          </Link>
        ))}
      </nav>

      <form className="flex max-w-xl flex-wrap items-center gap-2">
        <input type="hidden" name="tab" value={tab} />
        <input
          name="q"
          defaultValue={q}
          placeholder="Name, email, customer or trading account ID"
          className={cn(adminInput, "flex-1")}
        />
        <label className="flex items-center gap-1.5 text-xs text-muted">
          <input type="checkbox" name="show" value="all" defaultChecked={all} />
          {tab === "demo" ? "Include customers without a demo account" : "Include customers with no balance"}
        </label>
        <button className="h-10 rounded-lg bg-surface-strong px-4 text-sm font-semibold">Search</button>
      </form>

      {demo && (
        <DemoAccountsTable
          rows={demo.rows.map((r) => ({ user: r.user }))}
          initial={{
            metrics: Object.fromEntries(demo.rows.map((r) => [r.user.id, r.metrics])),
            positions: {},
            at: demo.at,
          }}
        />
      )}

      {live && (
        <div className="space-y-2">
          <AutoRefresh seconds={15} />
          <p className="text-xs text-subtle">
            Real balances from the ledger (refreshed every 15 seconds), valued in USD at current market prices.
            Read-only: to correct a real balance, open the customer and use the audited ledger adjustment on their user
            page.
          </p>
          <div className="glass overflow-x-auto rounded-2xl">
            <table className="w-full min-w-[900px] text-sm" data-testid="live-accounts">
              <thead className="text-left text-xs text-subtle uppercase">
                <tr className="border-b border-line">
                  <th className="px-4 py-3 font-medium">Customer</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Accounts</th>
                  <th className="px-4 py-3 font-medium">Holdings</th>
                  <th className="px-4 py-3 text-right font-medium">Total value</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {live.rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted">
                      No customers match.
                    </td>
                  </tr>
                )}
                {live.rows.map((r) => (
                  <tr key={r.user.id}>
                    <td className="px-4 py-3">
                      <span className="font-medium">{r.user.name}</span>
                      <span className="block text-xs text-muted">{r.user.email}</span>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {r.user.status.toLowerCase()}
                      <span className="block text-subtle">KYC {r.user.kycStatus.toLowerCase().replace("_", " ")}</span>
                    </td>
                    <td className="tabular px-4 py-3 text-right">{r.accounts}</td>
                    <td className="px-4 py-3 text-xs">
                      {r.holdings.length === 0 ? (
                        <span className="text-muted">No balance</span>
                      ) : (
                        <span className="flex flex-wrap gap-x-3 gap-y-1">
                          {r.holdings.slice(0, 4).map((h) => (
                            <span key={h.assetCode} className="tabular">
                              {qty(h.balance)} {h.assetCode}
                            </span>
                          ))}
                          {r.holdings.length > 4 && <span className="text-muted">+{r.holdings.length - 4} more</span>}
                        </span>
                      )}
                    </td>
                    <td className="tabular px-4 py-3 text-right font-medium">
                      {usd(r.totalUsd)}
                      {r.unpriced.length > 0 && (
                        <span className="block text-[11px] font-normal text-subtle">
                          + {r.unpriced.join(", ")} unpriced
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/admin/trading-accounts/${r.user.id}`}
                        className="rounded-lg bg-surface-strong px-3 py-1.5 text-xs font-semibold"
                      >
                        View
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="flex gap-2 text-sm">
        {page > 1 && (
          <Link href={href({ page: String(page - 1) })} className="rounded-full border border-line px-3 py-1.5">
            ← Newer
          </Link>
        )}
        {hasNext && (
          <Link href={href({ page: String(page + 1) })} className="rounded-full border border-line px-3 py-1.5">
            Older →
          </Link>
        )}
      </div>
    </div>
  );
}
