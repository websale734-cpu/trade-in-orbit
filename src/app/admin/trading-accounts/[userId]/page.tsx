import Link from "next/link";
import { notFound } from "next/navigation";
import { can, requirePermission } from "@/server/admin/rbac";
import { db } from "@/server/db";
import { demoMetricsFor, liveAccountsOf } from "@/server/sim/manager";
import { simAdjustments } from "@/server/sim/admin";
import { AccountPanel } from "@/components/admin/trading-accounts/account-panel";
import { LocalTime } from "@/components/ui/local-time";
import { cn } from "@/lib/utils";

export const metadata = { title: "Customer accounts" };

const usd = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const tone = (n: number) => (n > 0 ? "text-up" : n < 0 ? "text-down" : "");
const qty = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 8 });

export default async function CustomerTradingAccounts({ params }: PageProps<"/admin/trading-accounts/[userId]">) {
  const { user: admin } = await requirePermission("trading.manage");
  const { userId } = await params;
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, role: true, status: true },
  });
  if (!user || user.role !== "USER") notFound();
  const [initial, adjustments, live] = await Promise.all([
    demoMetricsFor([user.id], { withPositions: true }),
    simAdjustments(user.id, 20),
    liveAccountsOf(user.id),
  ]);
  const liveTotal = live.reduce((s, a) => s + a.holdings.reduce((t, h) => t + (h.valueUsd ?? 0), 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/admin/trading-accounts" className="text-xs text-muted hover:text-fg">
            ← All accounts
          </Link>
          <h2 className="mt-1 text-xl font-semibold">{user.name}</h2>
          <p className="text-sm text-muted">
            {user.email} · {user.status.toLowerCase()}
          </p>
        </div>
        <Link href={`/admin/users/${user.id}`} className="text-sm text-muted hover:text-fg">
          Open customer profile →
        </Link>
      </div>

      <AccountPanel
        userId={user.id}
        initial={initial}
        canAdjust={can(admin, "trading.adjust")}
        canManage={can(admin, "trading.manage")}
      />

      <section className="glass min-w-0 rounded-2xl p-5">
        <h2 className="font-semibold">Demo balance changes</h2>
        <p className="mt-0.5 text-xs text-muted">
          Every credit, debit and balance change by staff, kept separate from trading profit and loss.
        </p>
        {adjustments.length === 0 ? (
          <p className="mt-3 text-sm text-muted">None.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm" data-testid="balance-changes">
              <thead className="text-left text-xs text-subtle uppercase">
                <tr className="border-b border-line">
                  <th className="py-2 pr-4 font-medium">Date</th>
                  <th className="py-2 pr-4 font-medium">Administrator</th>
                  <th className="py-2 pr-4 text-right font-medium">Previous</th>
                  <th className="py-2 pr-4 text-right font-medium">Change</th>
                  <th className="py-2 pr-4 text-right font-medium">New balance</th>
                  <th className="py-2 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {adjustments.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2 pr-4 text-xs">
                      <LocalTime date={a.at.toISOString()} />
                    </td>
                    <td className="py-2 pr-4">{a.admin}</td>
                    <td className="tabular py-2 pr-4 text-right">{usd(a.previous)}</td>
                    <td className={cn("tabular py-2 pr-4 text-right font-medium", tone(a.amount))}>
                      {a.amount > 0 ? "+" : ""}
                      {usd(a.amount)}
                    </td>
                    <td className="tabular py-2 pr-4 text-right">{usd(a.next)}</td>
                    <td className="py-2 text-xs break-words text-muted">{a.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="glass min-w-0 rounded-2xl p-5" data-testid="live-panel">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 font-semibold">
              Live accounts
              <span className="rounded-full bg-up/15 px-2 py-0.5 text-[11px] font-bold tracking-wider text-up">
                REAL MONEY
              </span>
            </h2>
            <p className="mt-0.5 max-w-2xl text-xs text-muted">
              Read-only: real balances come from the ledger and change only through deposits, trades, withdrawals and
              recorded adjustments. Live accounts are crypto wallets without leverage, so they have no equity or margin
              figures. To correct a real balance, use the audited ledger adjustment on the{" "}
              <Link href={`/admin/users/${user.id}`} className="underline">
                customer profile
              </Link>
              .
            </p>
          </div>
          <span className="tabular text-sm font-semibold">{usd(liveTotal)}</span>
        </div>
        {live.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No live accounts.</p>
        ) : (
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {live.map((a) => (
              <div key={a.id} className="rounded-xl border border-line bg-surface p-3">
                <p className="text-sm font-medium">
                  {a.name} <span className="text-xs text-subtle">· {a.type.toLowerCase()}</span>
                </p>
                {a.holdings.length === 0 ? (
                  <p className="mt-1 text-xs text-muted">No balance.</p>
                ) : (
                  <dl className="mt-2 space-y-1 text-sm">
                    {a.holdings.map((h) => (
                      <div key={h.assetCode} className="flex justify-between gap-3">
                        <dt className="text-muted">{h.assetCode}</dt>
                        <dd className="tabular text-right">
                          {qty(h.balance)}
                          <span className="ml-2 text-xs text-subtle">
                            {h.valueUsd === null ? "unpriced" : usd(h.valueUsd)}
                          </span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
