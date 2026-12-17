import Link from "next/link";
import { can, requirePermission } from "@/server/admin/rbac";
import { tradingOverview } from "@/server/sim/admin";
import { LocalTime } from "@/components/ui/local-time";
import { ActionForm } from "@/components/admin/action-form";
import { adminButton } from "@/components/admin/styles";
import { cn } from "@/lib/utils";
import { runEngineNow } from "./actions";

export const metadata = { title: "Overview" };

const usd = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const tone = (n: number) => (n > 0 ? "text-up" : n < 0 ? "text-down" : "");

function Stat({
  label,
  value,
  hint,
  className,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className="glass rounded-2xl p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className={cn("tabular mt-1 text-lg font-semibold", className)}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-subtle">{hint}</p>}
    </div>
  );
}

function Dot({ ok, warn }: { ok: boolean; warn?: boolean }) {
  return <span className={cn("inline-block h-2 w-2 rounded-full", ok ? "bg-up" : warn ? "bg-warn" : "bg-down")} />;
}

export default async function AdminTradingOverview() {
  const { user } = await requirePermission("trading.view");
  const o = await tradingOverview();
  const td = o.market.twelveData;
  const unrealizedTotal = Math.round((o.realizedNet + o.unrealized) * 100) / 100;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="trading-overview">
        <Stat
          label="Trading customers"
          value={o.accounts.toLocaleString("en-US")}
          hint="Customers with a simulated account"
        />
        <Stat
          label="Total simulated balances"
          value={usd(o.totalBalance)}
          hint={`Margin in use ${usd(o.usedMargin)}`}
        />
        <Stat label="Open positions" value={o.openPositions} hint={`${o.closedPositions} closed`} />
        <Stat label="Pending orders" value={o.pendingOrders} hint="Waiting for their price" />
        <Stat label="Total trading volume" value={usd(o.volumeUsd)} hint="Notional of every opened trade" />
        <Stat
          label="Realised P&L (customers)"
          value={usd(o.realizedNet)}
          className={tone(o.realizedNet)}
          hint={`Gross ${usd(o.realizedGross)} · commission ${usd(o.commissions)}`}
        />
        <Stat
          label="Unrealised P&L (customers)"
          value={usd(o.unrealized)}
          className={tone(o.unrealized)}
          hint="Open positions at current prices"
        />
        <Stat
          label="Aggregate simulated P&L"
          value={usd(unrealizedTotal)}
          className={tone(unrealizedTotal)}
          hint="Realised + unrealised"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="glass rounded-2xl p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h2 className="font-semibold">Trading engine</h2>
            {can(user, "trading.manage") && (
              <ActionForm action={runEngineNow}>
                <button className={cn(adminButton, "bg-surface-strong")}>Run engine now</button>
              </ActionForm>
            )}
          </div>
          <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm" data-testid="engine-status">
            <dt className="text-muted">Status</dt>
            <dd className="flex items-center gap-2">
              <Dot ok={o.engine.healthy} warn={!o.engine.lastError} />
              {o.engine.healthy
                ? "Running"
                : o.engine.lastRunAt
                  ? o.engine.lastError
                    ? "Errors on last run"
                    : "Idle (no recent run)"
                  : "Not run yet"}
            </dd>
            <dt className="text-muted">Last run</dt>
            <dd>{o.engine.lastRunAt ? <LocalTime date={o.engine.lastRunAt.toISOString()} /> : "—"}</dd>
            <dt className="text-muted">Last result</dt>
            <dd className="text-xs text-muted">
              {o.engine.details
                ? `${o.engine.details.checked ?? 0} checked · ${o.engine.details.closed ?? 0} closed · ${o.engine.details.filled ?? 0} filled · ${o.engine.details.stopOuts ?? 0} stop outs · ${o.engine.details.ms ?? 0} ms`
                : "—"}
            </dd>
            {o.engine.lastError && (
              <>
                <dt className="text-muted">Last error</dt>
                <dd className="text-xs break-words text-down">{o.engine.lastError}</dd>
              </>
            )}
          </dl>
          <p className="mt-4 text-xs leading-relaxed text-subtle">
            The engine runs whenever customers have the terminal open (every few seconds) and from the cron job. Late
            runs replay 1-minute price history, so settlement doesn&apos;t depend on timing. For prompt settlement when
            nobody is online, call /api/cron/process every minute from an external scheduler.
          </p>
        </section>

        <section className="glass rounded-2xl p-5">
          <h2 className="font-semibold">Market data</h2>
          <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm" data-testid="market-status">
            <dt className="text-muted">Binance (crypto)</dt>
            <dd className="flex items-center gap-2">
              <Dot ok={o.market.binance.ok} />
              {o.market.binance.ok
                ? `Connected · ${o.market.binance.ms} ms`
                : `Unreachable (${o.market.binance.error})`}
            </dd>
            <dt className="text-muted">Twelve Data</dt>
            <dd className="flex items-center gap-2">
              <Dot ok={td.configured && td.errors.length === 0} warn />
              {td.configured
                ? td.lastSuccessAt
                  ? "Connected"
                  : "Configured, no data yet"
                : "Not in use: crypto only (set TWELVEDATA_API_KEY to offer forex, metals, stocks and indices)"}
            </dd>
            <dt className="text-muted">Last good quote</dt>
            <dd>{td.lastSuccessAt ? <LocalTime date={td.lastSuccessAt.toISOString()} /> : "—"}</dd>
            <dt className="text-muted">Credits used</dt>
            <dd className="tabular">
              {td.usage.minute}/{td.usage.perMinute} this minute · {td.usage.day}/{td.usage.perDay} today
            </dd>
          </dl>
          {td.errors.length > 0 && (
            <ul className="mt-4 space-y-1 text-xs">
              {td.errors.slice(0, 6).map((e) => (
                <li key={e.symbol} className="break-words text-warn">
                  {e.symbol}: {e.error}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="glass rounded-2xl p-5">
          <h2 className="font-semibold">Recent trading activity</h2>
          <ul className="mt-3 divide-y divide-line text-sm" data-testid="recent-deals">
            {o.recentDeals.length === 0 && <li className="py-3 text-muted">No trades yet.</li>}
            {o.recentDeals.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                <span className="min-w-0">
                  <Link href={`/admin/users/${d.user.id}#trading`} className="font-medium hover:underline">
                    {d.user.name}
                  </Link>{" "}
                  <span className="text-muted">
                    {d.entry === "IN" ? "opened" : "closed"} {d.side} {Number(d.lots)} {d.symbol} @{" "}
                    {Number(d.price).toFixed(d.instrument.digits)}
                    {d.reason && d.entry === "OUT" ? ` (${d.reason.replace("_", " ").toLowerCase()})` : ""}
                  </span>
                </span>
                <span className="flex items-center gap-3 text-xs">
                  {d.entry === "OUT" && (
                    <span className={cn("tabular font-medium", tone(Number(d.profitUsd)))}>
                      {usd(Number(d.profitUsd))}
                    </span>
                  )}
                  <span className="text-subtle">
                    <LocalTime date={d.createdAt.toISOString()} />
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
        <section className="glass rounded-2xl p-5">
          <h2 className="font-semibold">Recent administrator actions</h2>
          <ul className="mt-3 divide-y divide-line text-sm">
            {o.recentActions.length === 0 && <li className="py-3 text-muted">None yet.</li>}
            {o.recentActions.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                <span>
                  <span className="font-medium">{a.actor?.name ?? "System"}</span>{" "}
                  <span className="text-muted">{a.action.replace("trading.", "").replace("_", " ")}</span>
                  {a.targetType === "instrument" && <span className="text-muted"> · {a.targetId}</span>}
                </span>
                <span className="text-xs text-subtle">
                  <LocalTime date={a.createdAt.toISOString()} />
                </span>
              </li>
            ))}
          </ul>
          <Link href="/admin/audit" className="mt-3 inline-block text-xs text-muted hover:text-fg">
            Full audit log →
          </Link>
        </section>
      </div>
    </div>
  );
}
