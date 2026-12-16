import Link from "next/link";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { can, requirePermission } from "@/server/admin/rbac";
import { db } from "@/server/db";
import { demoMetricsFor, liveAccountsOf } from "@/server/sim/manager";
import { closedTradesBetween, performance, statement, totals, type PeriodRow } from "@/server/sim/reports";
import { correctableTrades, customerAuditLog } from "@/server/sim/account-admin";
import { AccountPanel } from "@/components/admin/trading-accounts/account-panel";
import { ActivityTable } from "@/components/admin/trading-accounts/activity-table";
import { adminInput } from "@/components/admin/styles";
import { LocalTime } from "@/components/ui/local-time";
import { cn } from "@/lib/utils";

export const metadata = { title: "Customer account" };

const usd = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (n: number) => `${n > 0 ? "+" : ""}${usd(n)}`;
const tone = (n: number) => (n > 0 ? "text-up" : n < 0 ? "text-down" : "");
const qty = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 8 });
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

const PERIODS = { daily: "Daily", weekly: "Weekly", monthly: "Monthly" } as const;
type Period = keyof typeof PERIODS;

const ACTION_LABEL: Record<string, string> = {
  "trading.adjust": "Balance credit/debit",
  "trading.edit_figure": "Edited account figure",
  "trading.add_activity": "Added activity",
  "trading.correct_activity": "Corrected activity",
  "trading.correct_trade": "Trade correction",
  "trading.close_position": "Closed position",
  "trading.account_status": "Trading permission",
};

function periodLabel(iso: string, p: Period) {
  const d = new Date(iso);
  if (p === "monthly") return d.toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
  if (p === "weekly")
    return `Week of ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`;
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

export default async function CustomerAccountManagement({
  params,
  searchParams,
}: PageProps<"/admin/trading-accounts/[userId]">) {
  const { user: admin } = await requirePermission("trading.manage");
  const { userId } = await params;
  const sp = await searchParams;
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      status: true,
      tradingAccount: { select: { id: true, accountId: true } },
    },
  });
  if (!user || user.role !== "USER") notFound();

  const period: Period = typeof sp.period === "string" && sp.period in PERIODS ? (sp.period as Period) : "daily";
  const now = new Date();
  const fromStr = day(sp.from) ?? isoDay(new Date(now.getTime() - 30 * 86_400_000));
  const toStr = day(sp.to) ?? isoDay(now);
  let from = new Date(`${fromStr}T00:00:00Z`);
  let to = new Date(new Date(`${toStr}T00:00:00Z`).getTime() + 86_400_000);
  if (to <= from || to.getTime() - from.getTime() > 366 * 86_400_000) {
    from = new Date(now.getTime() - 30 * 86_400_000);
    to = new Date(now.getTime() + 86_400_000);
  }

  const [initial, tot, perf, st, tradesInRange, trades, auditRows, live] = await Promise.all([
    demoMetricsFor([user.id], { withPositions: true }),
    totals(user.id),
    performance(user.id),
    user.tradingAccount ? statement(user.tradingAccount.accountId, from, to) : statement("none", from, to),
    closedTradesBetween(user.id, from, to),
    correctableTrades(user.id),
    customerAuditLog(user.id),
    liveAccountsOf(user.id),
  ]);
  const rows: PeriodRow[] = perf[period];
  const liveTotal = live.reduce((s, a) => s + a.holdings.reduce((t, h) => t + (h.valueUsd ?? 0), 0), 0);
  const rangeQs = (over: Record<string, string>) =>
    `?${new URLSearchParams({ period, from: fromStr, to: toStr, ...over })}`;
  const sm = st.summary;
  const tradeResult = tradesInRange.reduce((s, t) => s + t.profitUsd, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/admin/trading-accounts" className="text-xs text-muted hover:text-fg">
            ← All accounts
          </Link>
          <h2 className="mt-1 text-xl font-semibold">{user.name}</h2>
          <p className="text-sm text-muted">
            {user.email} · {user.status.toLowerCase()} · customer ID <span className="font-mono">{user.id}</span>
          </p>
        </div>
        <Link href={`/admin/users/${user.id}`} className="text-sm text-muted hover:text-fg">
          Open customer profile →
        </Link>
      </div>

      <nav aria-label="Sections" className="flex flex-wrap gap-2 text-sm">
        {[
          ["#figures", "Account figures"],
          ["#positions", "Positions"],
          ["#performance", "Trading performance"],
          ["#activity", "Activity & statements"],
          ["#audit", "Audit log"],
          ["#live", "Live accounts"],
        ].map(([href, label]) => (
          <a key={href} href={href} className="rounded-full border border-line px-3 py-1 text-muted hover:text-fg">
            {label}
          </a>
        ))}
      </nav>

      <AccountPanel
        userId={user.id}
        initial={{ ...initial, totals: { [user.id]: tot } }}
        trades={trades}
        canAdjust={can(admin, "trading.adjust")}
        canManage={can(admin, "trading.manage")}
      />

      <section className="glass min-w-0 rounded-2xl p-5" id="performance" data-testid="admin-performance">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">Trading performance</h2>
            <p className="mt-0.5 max-w-2xl text-xs text-muted">
              As on the customer&apos;s page: realised results after commission by close date (UTC), from executed
              trades only. Trade corrections are listed separately; post one from Realised profit/loss → Correct.
            </p>
          </div>
          <div className="flex gap-1 rounded-full border border-line p-1 text-sm">
            {(Object.keys(PERIODS) as Period[]).map((p) => (
              <Link
                key={p}
                href={`${rangeQs({ period: p })}#performance`}
                scroll={false}
                aria-current={p === period ? "page" : undefined}
                className={cn(
                  "rounded-full px-3 py-1",
                  p === period ? "bg-surface-strong text-fg" : "text-muted hover:text-fg",
                )}
              >
                {PERIODS[p]}
              </Link>
            ))}
          </div>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          {[
            ["Completed trades", String(tot.closes)],
            ["Winning / losing", `${tot.wins} / ${tot.losses}`],
            ["Realised (after commission)", signed(tot.realizedNet)],
            ["Trade corrections", signed(tot.tradeCorrections)],
          ].map(([k, v]) => (
            <div key={k} className="rounded-xl border border-line bg-surface p-3">
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="tabular mt-0.5 font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
        {rows.length === 0 ? (
          <p className="mt-4 text-sm text-muted">No trading activity in this period yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="text-left text-xs text-subtle uppercase">
                <tr className="border-b border-line">
                  <th className="py-2 pr-4 font-medium">Period</th>
                  <th className="py-2 pr-4 text-right font-medium">Completed trades</th>
                  <th className="py-2 pr-4 text-right font-medium">Volume</th>
                  <th className="py-2 pr-4 text-right font-medium">Commission</th>
                  <th className="py-2 pr-4 text-right font-medium">Result</th>
                  <th className="py-2 text-right font-medium">Trade corrections</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => (
                  <tr key={r.period}>
                    <td className="py-2 pr-4">{periodLabel(r.period, period)}</td>
                    <td className="tabular py-2 pr-4 text-right">{r.closes}</td>
                    <td className="tabular py-2 pr-4 text-right">{usd(r.volume)}</td>
                    <td className="tabular py-2 pr-4 text-right">{usd(r.commission)}</td>
                    <td className={cn("tabular py-2 pr-4 text-right font-medium", tone(r.net))}>{signed(r.net)}</td>
                    <td className={cn("tabular py-2 text-right", tone(r.corrections))}>
                      {r.corrections ? signed(r.corrections) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="glass min-w-0 space-y-4 rounded-2xl p-5" id="activity" data-testid="admin-statement">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-semibold">Account activity &amp; statements</h2>
            <p className="mt-0.5 max-w-2xl text-xs text-muted">
              The customer&apos;s Account activity and downloadable statement for the chosen dates (UTC), straight from
              the ledger.
            </p>
          </div>
          <form className="flex flex-wrap items-end gap-2" action="#activity">
            <input type="hidden" name="period" value={period} />
            <label className="block">
              <span className="mb-1 block text-xs text-muted">From</span>
              <input type="date" name="from" defaultValue={fromStr} className={cn(adminInput, "h-9")} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-muted">To</span>
              <input type="date" name="to" defaultValue={toStr} className={cn(adminInput, "h-9")} />
            </label>
            <button className="h-9 rounded-lg bg-surface-strong px-3 text-sm font-semibold">Show</button>
            <a
              href={`/api/admin/trading-accounts/statement?${new URLSearchParams({ user: user.id, from: fromStr, to: toStr })}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-surface-strong px-3 text-sm font-semibold"
              data-testid="admin-statement-download"
            >
              <Download className="h-4 w-4" /> Download statement
            </a>
          </form>
        </div>

        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 xl:grid-cols-6" data-testid="statement-summary">
          {[
            ["Opening balance", usd(st.opening)],
            ["Closing balance", usd(st.closing)],
            ["Funding / withdrawals (simulated)", `${signed(sm.funding)} / ${signed(sm.withdrawals)}`],
            ["Credits / debits", `${signed(sm.credits)} / ${signed(sm.debits)}`],
            [
              "Adjustments / corrections",
              `${signed(sm.adjustments)} / ${signed(sm.corrections + sm.tradeCorrections)}`,
            ],
            [`Closed trades (${tradesInRange.length})`, `${signed(tradeResult)} realised`],
          ].map(([k, v]) => (
            <div key={k} className="rounded-xl border border-line bg-surface p-3">
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="tabular mt-0.5 font-semibold">{v}</dd>
            </div>
          ))}
        </dl>

        <ActivityTable userId={user.id} lines={st.lines} canAdjust={can(admin, "trading.adjust")} />
      </section>

      <section className="glass min-w-0 rounded-2xl p-5" id="audit">
        <h2 className="font-semibold">Audit log</h2>
        <p className="mt-0.5 text-xs text-muted">
          Every administrative action on this customer&apos;s trading account: administrator, date and time, previous
          and new value, and reason. Append-only.
        </p>
        {auditRows.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No administrative actions yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm" data-testid="customer-audit">
              <thead className="text-left text-xs text-subtle uppercase">
                <tr className="border-b border-line">
                  <th className="py-2 pr-4 font-medium">Date &amp; time</th>
                  <th className="py-2 pr-4 font-medium">Administrator</th>
                  <th className="py-2 pr-4 font-medium">Action</th>
                  <th className="py-2 pr-4 font-medium">Previous → new</th>
                  <th className="py-2 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {auditRows.map((a) => (
                  <tr key={a.id} className="align-top">
                    <td className="py-2 pr-4 text-xs whitespace-nowrap">
                      <LocalTime date={a.at} />
                    </td>
                    <td className="py-2 pr-4">
                      {a.admin}
                      <span className="block text-xs text-subtle">{a.adminEmail}</span>
                    </td>
                    <td className="py-2 pr-4">
                      {ACTION_LABEL[a.action] ?? a.action}
                      {a.summary && <span className="block text-xs text-subtle">{a.summary}</span>}
                    </td>
                    <td className="tabular py-2 pr-4 text-xs">
                      {a.previous ?? "—"} → {a.next ?? "—"}
                    </td>
                    <td className="py-2 text-xs break-words text-muted">{a.reason ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="glass min-w-0 rounded-2xl p-5" data-testid="live-panel" id="live">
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
