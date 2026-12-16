import type { Metadata } from "next";
import Link from "next/link";
import { Activity, BarChart3, Download, Gauge, Layers, PiggyBank, Scale, TrendingUp, Wallet } from "lucide-react";
import { requireUser } from "@/server/auth/dal";
import { ensureTradingAccount } from "@/server/sim/core";
import { accountSnapshot } from "@/server/sim/account";
import { performance, statement, totals, type PeriodRow } from "@/server/sim/reports";
import { accountVersion } from "@/server/sim/live";
import { AccountLiveRefresh } from "@/components/trading/account-live-refresh";
import { EmptyState, Panel, StatCard, segmentedItem, segmentedWrap } from "@/components/app/ui";
import { LocalTime } from "@/components/ui/local-time";
import { fmtUsd, pnlClass } from "@/components/trading/format";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Trading account" };

const PERIODS = { daily: "Daily", weekly: "Weekly", monthly: "Monthly" } as const;
type Period = keyof typeof PERIODS;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

function periodLabel(iso: string, p: Period) {
  const d = new Date(iso);
  if (p === "monthly") return d.toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
  if (p === "weekly")
    return `Week of ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}`;
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

export default async function TradingAccountPage({ searchParams }: PageProps<"/trading/account">) {
  const { user } = await requireUser("/trading/account");
  const sp = await searchParams;
  const period: Period = typeof sp.period === "string" && sp.period in PERIODS ? (sp.period as Period) : "daily";
  const ta = await ensureTradingAccount(user.id);
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const recentFrom = new Date(now.getTime() - 30 * 86_400_000);
  const [snap, tot, perf, recent, version] = await Promise.all([
    accountSnapshot(ta),
    totals(user.id),
    performance(user.id),
    statement(ta.accountId, recentFrom, new Date(now.getTime() + 60_000)),
    accountVersion(user.id),
  ]);
  const m = snap.metrics;
  const rows: PeriodRow[] = perf[period];
  const maxAbs = Math.max(1, ...rows.map((r) => Math.abs(r.net)));
  const winRate = tot.closes ? Math.round((tot.wins / tot.closes) * 100) : null;

  return (
    <>
      <AccountLiveRefresh version={version.v} open={version.open} />
      <section aria-label="Account overview" className="grid gap-4 sm:grid-cols-2 sm:gap-6 xl:grid-cols-4">
        <StatCard
          label="Account balance"
          value={fmtUsd(m.balance)}
          icon={<Wallet className="h-4 w-4" />}
          hint="Settled simulated money"
        />
        <StatCard
          label="Account equity"
          value={fmtUsd(m.equity)}
          icon={<Scale className="h-4 w-4" />}
          hint="Balance + floating P&L"
        />
        <StatCard
          label="Available funds"
          value={fmtUsd(m.available)}
          icon={<PiggyBank className="h-4 w-4" />}
          hint="Balance not held as margin"
        />
        <StatCard
          label="Free margin"
          value={fmtUsd(m.freeMargin)}
          icon={<Gauge className="h-4 w-4" />}
          hint={m.marginLevel === null ? "No margin in use" : `Margin level ${m.marginLevel.toFixed(1)}%`}
        />
        <StatCard
          label="Used margin"
          value={fmtUsd(m.usedMargin)}
          icon={<Layers className="h-4 w-4" />}
          hint={`${m.openPositions} open position${m.openPositions === 1 ? "" : "s"}`}
        />
        <StatCard
          label="Total trading volume"
          value={fmtUsd(tot.volumeUsd)}
          icon={<BarChart3 className="h-4 w-4" />}
          hint={`${tot.opened} trades opened · ${Number(tot.lots.toFixed(2))} lots`}
        />
        <StatCard
          label="Realised profit/loss"
          value={fmtUsd(tot.realizedNet, { sign: true })}
          valueClassName={pnlClass(tot.realizedNet)}
          icon={<TrendingUp className="h-4 w-4" />}
          hint={`After ${fmtUsd(tot.commissions)} commission${winRate === null ? "" : ` · ${winRate}% winning closes`}${tot.tradeCorrections ? ` · trade corrections ${fmtUsd(tot.tradeCorrections, { sign: true })} (shown separately)` : ""}`}
        />
        <StatCard
          label="Unrealised profit/loss"
          value={fmtUsd(m.unrealized, { sign: true })}
          valueClassName={pnlClass(m.unrealized)}
          icon={<Activity className="h-4 w-4" />}
          hint="Open positions at current prices"
        />
      </section>

      <Panel
        title="Trading performance"
        description="Realised results after commission, by when trades were closed (UTC). Simulated money."
        action={
          <div className={segmentedWrap}>
            {(Object.keys(PERIODS) as Period[]).map((p) => (
              <Link
                key={p}
                href={`/trading/account?period=${p}`}
                scroll={false}
                aria-current={p === period ? "page" : undefined}
                className={cn(
                  segmentedItem,
                  "px-3 py-1.5",
                  p === period ? "bg-surface-strong" : "text-muted hover:text-fg",
                )}
              >
                {PERIODS[p]}
              </Link>
            ))}
          </div>
        }
      >
        {rows.length === 0 ? (
          <EmptyState
            icon={<BarChart3 className="h-5 w-5" />}
            title="No trading activity in this period yet"
            body="Results appear here once you close trades."
          />
        ) : (
          <ul className="space-y-2" data-testid="performance">
            {rows.map((r) => (
              <li
                key={r.period}
                className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_auto] items-center gap-3 text-sm sm:grid-cols-[10rem_minmax(0,1fr)_7rem_7rem]"
              >
                <span className="truncate text-muted">{periodLabel(r.period, period)}</span>
                <span className="relative h-2.5 rounded-full bg-surface-strong" aria-hidden>
                  <span
                    className={cn("absolute inset-y-0 left-0 rounded-full", r.net >= 0 ? "bg-up" : "bg-down")}
                    style={{ width: `${Math.max(2, (Math.abs(r.net) / maxAbs) * 100)}%` }}
                  />
                </span>
                <span className={cn("tabular text-right font-medium", pnlClass(r.net))}>
                  {fmtUsd(r.net, { sign: true })}
                </span>
                <span className="tabular hidden text-right text-xs text-muted sm:block">
                  {r.closes} close{r.closes === 1 ? "" : "s"}
                </span>
                {r.corrections !== 0 && (
                  <span className="col-span-full -mt-1 text-right text-xs text-subtle" data-testid="period-correction">
                    Trade corrections by Trade In Orbit:{" "}
                    <span className={cn("tabular", pnlClass(r.corrections))}>
                      {fmtUsd(r.corrections, { sign: true })}
                    </span>{" "}
                    (not included above)
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <div className="grid gap-4 sm:gap-6 lg:grid-cols-3">
        <Panel
          title="Download statement"
          description="CSV with opening and closing balance, every balance movement and every closed trade."
          className="lg:col-span-1"
        >
          <form action="/api/trading/statement" method="get" className="space-y-3">
            <label className="block">
              <span className="mb-1.5 block text-xs text-muted">From (UTC)</span>
              <input
                type="date"
                name="from"
                required
                defaultValue={isoDay(monthStart)}
                className="h-11 w-full rounded-xl border border-line-strong bg-surface px-3 text-sm"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs text-muted">To (UTC)</span>
              <input
                type="date"
                name="to"
                required
                defaultValue={isoDay(now)}
                className="h-11 w-full rounded-xl border border-line-strong bg-surface px-3 text-sm"
              />
            </label>
            <button
              type="submit"
              className="bg-brand inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold text-white"
            >
              <Download className="h-4 w-4" /> Download statement
            </button>
          </form>
        </Panel>

        <Panel title="Account activity" description="Last 30 days. Simulated money." className="lg:col-span-2">
          {recent.lines.length === 0 ? (
            <EmptyState icon={<Wallet className="h-5 w-5" />} title="No activity in the last 30 days" />
          ) : (
            <ul className="divide-y divide-line text-sm" data-testid="statement-lines">
              {[...recent.lines]
                .reverse()
                .slice(0, 50)
                .map((l) => (
                  <li
                    key={`${l.reference}-${l.at}`}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3"
                    data-ref={l.ref}
                  >
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2 font-medium">
                        {l.kind}
                        {l.status !== "Completed" && (
                          <span className="rounded-full bg-warn/15 px-2 py-0.5 text-[11px] font-semibold text-warn">
                            {l.status}
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-xs text-muted">{l.description}</span>
                      {l.reason && <span className="block text-xs text-subtle">Reason: {l.reason}</span>}
                      {l.correction && (
                        <span className="block text-xs text-subtle">
                          {l.correctedAmount !== l.amount && <>Amount corrected to {fmtUsd(l.correctedAmount)}. </>}
                          {l.originalDescription && <>Originally &ldquo;{l.originalDescription}&rdquo;. </>}
                          Reason: {l.correction.reason}
                        </span>
                      )}
                      <span className="block text-[11px] text-subtle">Ref {l.ref}</span>
                    </span>
                    <span className="text-right">
                      <span className={cn("tabular block font-medium", pnlClass(l.amount))}>
                        {fmtUsd(l.amount, { sign: true })}
                      </span>
                      <span className="block text-xs text-subtle">
                        Balance {fmtUsd(l.balance)} · <LocalTime date={l.at} />
                      </span>
                    </span>
                  </li>
                ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
