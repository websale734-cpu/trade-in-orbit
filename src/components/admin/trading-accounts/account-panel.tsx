"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, Pencil } from "lucide-react";
import { FormMessage } from "@/components/ui/form";
import { ActionForm } from "@/components/admin/action-form";
import { adminButton, adminInput } from "@/components/admin/styles";
import { closeSimPosition, setSimBalance, setSimStatus } from "@/app/admin/trading/actions";
import { cn } from "@/lib/utils";
import { useAdminMetrics, usd, tone, levelText, type AdminLive } from "./use-admin-metrics";

/**
 * One customer's demo (simulated) trading account, live. The balance is
 * editable (recorded as an admin credit/debit and shown on the customer's
 * terminal within seconds); the other figures are calculated from the balance
 * and the open positions at live market prices, so they can't be typed in.
 */
export function AccountPanel({
  userId,
  initial,
  canAdjust,
  canManage,
}: {
  userId: string;
  initial: AdminLive;
  canAdjust: boolean;
  canManage: boolean;
}) {
  const router = useRouter();
  const { data, error, refresh } = useAdminMetrics(initial, { user: userId });
  const m = data.metrics[userId];
  const positions = data.positions[userId] ?? [];
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const afterChange = () => {
    void refresh();
    router.refresh();
  };

  const calc: [string, string, string, string][] = [
    ["Equity", usd(m.equity), "", "Balance + floating P/L"],
    ["Floating P/L", usd(m.unrealized), tone(m.unrealized), "Open positions at live prices"],
    ["Used margin", usd(m.usedMargin), "", "Margin held by open positions"],
    ["Free margin", usd(m.freeMargin), m.freeMargin < 0 ? "text-down" : "", "Equity − used margin"],
    ["Margin level", levelText(m.marginLevel), "", "Equity ÷ used margin × 100"],
  ];

  return (
    <section className="glass min-w-0 space-y-5 rounded-2xl p-5" data-testid="account-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          Demo trading account
          <span className="rounded-full bg-warn/15 px-2 py-0.5 text-[11px] font-bold tracking-wider text-warn">
            SIMULATED
          </span>
        </h2>
        <p className="flex items-center gap-2 text-xs text-subtle" aria-live="polite">
          <span className={cn("inline-block h-2 w-2 rounded-full", error ? "bg-warn" : "bg-up")} />
          {error ? (
            `Live update paused: ${error}`
          ) : (
            <>
              Live · updated <span suppressHydrationWarning>{new Date(data.at).toLocaleTimeString()}</span>
            </>
          )}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <div className="rounded-xl border border-accent/40 bg-surface p-3" data-testid="metric-balance">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted">Balance</span>
            {canAdjust && (
              <button
                type="button"
                onClick={() => setEditing((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline"
                aria-expanded={editing}
              >
                <Pencil className="h-3 w-3" />
                {editing ? "Cancel" : "Edit"}
              </button>
            )}
          </div>
          <div className="tabular mt-0.5 text-lg font-semibold" data-field="balance">
            {usd(m.balance)}
          </div>
          <div className="mt-0.5 text-[11px] text-subtle">Editable</div>
        </div>
        {calc.map(([label, value, cls, hint]) => (
          <div
            key={label}
            className="rounded-xl border border-line bg-surface p-3"
            data-testid={`metric-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`}
          >
            <span className="flex items-center gap-1 text-xs text-muted">
              {label}
              <Lock className="h-3 w-3 text-subtle" aria-label="Calculated, not editable" />
            </span>
            <div className={cn("tabular mt-0.5 text-lg font-semibold", cls)}>{value}</div>
            <div className="mt-0.5 text-[11px] text-subtle">{hint}</div>
          </div>
        ))}
      </div>

      {notice && !editing && (
        <p role="status" className="rounded-lg bg-up/10 px-3 py-2 text-sm text-up" data-testid="balance-notice">
          {notice} The customer&apos;s terminal shows it within a few seconds.
        </p>
      )}

      {editing && canAdjust && (
        <BalanceForm
          userId={userId}
          current={m.balance}
          usedMargin={m.usedMargin}
          onDone={(msg) => {
            setEditing(false);
            setNotice(msg);
            afterChange();
          }}
        />
      )}

      <p className="text-xs text-subtle">
        Equity, floating P/L, margin and margin level are calculated from the balance and the open positions at live
        market prices, exactly as on the customer&apos;s terminal, so they can&apos;t be typed in. They change when the
        balance changes, prices move, or positions open and close.
      </p>

      <div>
        <h3 className="text-sm font-semibold">Open positions ({positions.length})</h3>
        {positions.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No open positions.</p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm" data-testid="admin-open-positions">
              <thead className="text-left text-xs text-subtle uppercase">
                <tr className="border-b border-line">
                  <th className="py-2 pr-4 font-medium">Symbol</th>
                  <th className="py-2 pr-4 font-medium">Side</th>
                  <th className="py-2 pr-4 text-right font-medium">Lots</th>
                  <th className="py-2 pr-4 text-right font-medium">Open</th>
                  <th className="py-2 pr-4 text-right font-medium">Current</th>
                  <th className="py-2 pr-4 text-right font-medium">Margin</th>
                  <th className="py-2 pr-4 text-right font-medium">Floating P/L</th>
                  <th className="py-2 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {positions.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 pr-4 font-medium">{p.symbol}</td>
                    <td className={cn("py-2 pr-4 text-xs font-semibold", p.side === "BUY" ? "text-up" : "text-down")}>
                      {p.side}
                    </td>
                    <td className="tabular py-2 pr-4 text-right">{p.lots}</td>
                    <td className="tabular py-2 pr-4 text-right">{p.openPrice}</td>
                    <td className="tabular py-2 pr-4 text-right">{p.currentPrice ?? "—"}</td>
                    <td className="tabular py-2 pr-4 text-right">{usd(p.marginUsd)}</td>
                    <td className={cn("tabular py-2 pr-4 text-right font-medium", tone(p.pnlUsd ?? 0))}>
                      {p.pnlUsd === null ? "—" : usd(p.pnlUsd)}
                    </td>
                    <td className="py-2 text-right">
                      {canManage && <ClosePosition positionId={p.id} symbol={p.symbol} onDone={afterChange} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {canManage && (
        <ActionForm action={setSimStatus} className="max-w-xl rounded-xl border border-line p-4">
          <h3 className="text-sm font-semibold">Trading permission</h3>
          <input type="hidden" name="userId" value={userId} />
          <select name="status" defaultValue={m.status ?? "ENABLED"} className={adminInput}>
            <option value="ENABLED">Enabled: can open and close</option>
            <option value="CLOSE_ONLY">Close only: can close, can&apos;t open</option>
            <option value="DISABLED">Disabled: no trading (engine still settles)</option>
          </select>
          <input
            name="reason"
            placeholder="Reason (internal)"
            className={adminInput}
            required
            minLength={5}
            maxLength={500}
          />
          <button className={cn(adminButton, "bg-surface-strong")}>Save permission</button>
        </ActionForm>
      )}
    </section>
  );
}

function BalanceForm({
  userId,
  current,
  usedMargin,
  onDone,
}: {
  userId: string;
  current: number;
  usedMargin: number;
  onDone: (message: string) => void;
}) {
  const [state, action, pending] = useActionState(setSimBalance, undefined);
  const [target, setTarget] = useState(current.toFixed(2));
  useEffect(() => {
    if (state?.message) onDone(state.message);
    // Only react to a new result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  const t = Number(target.replace(/[,$\s]/g, ""));
  const diff = Number.isFinite(t) ? Math.round((t - current) * 100) / 100 : null;
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (pending) e.preventDefault();
      }}
      className={cn("max-w-xl space-y-3 rounded-xl border border-accent/40 p-4", pending && "opacity-60")}
      data-testid="balance-form"
    >
      <h3 className="text-sm font-semibold">Set simulated balance</h3>
      <FormMessage state={state} />
      <input type="hidden" name="userId" value={userId} />
      <label className="block">
        <span className="mb-1 block text-xs text-muted">New balance (simulated USD)</span>
        <input
          name="balance"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          className={adminInput}
          inputMode="decimal"
          required
        />
      </label>
      <p className="text-xs text-muted">
        {diff === null || diff === 0
          ? "Enter a different balance."
          : `Recorded as a ${diff > 0 ? "credit" : "debit"} of ${usd(Math.abs(diff))} (not trading profit or loss).`}
        {usedMargin > 0 ? ` It can't go below the ${usd(usedMargin)} held as margin.` : ""}
      </p>
      <label className="block">
        <span className="mb-1 block text-xs text-muted">Reason (internal, required)</span>
        <input name="reason" className={adminInput} required minLength={5} maxLength={500} />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs text-muted">Note shown to the customer (optional)</span>
        <input
          name="note"
          placeholder="Simulated funds added by Trade In Orbit"
          className={adminInput}
          maxLength={160}
        />
      </label>
      <button className={cn(adminButton, "bg-brand text-white")} disabled={pending}>
        {pending ? "Saving…" : "Save balance"}
      </button>
    </form>
  );
}

function ClosePosition({ positionId, symbol, onDone }: { positionId: string; symbol: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(closeSimPosition, undefined);
  useEffect(() => {
    if (state?.message) onDone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-lg bg-surface-strong px-3 py-1.5 text-xs font-semibold"
      >
        Close…
      </button>
    );
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (pending) e.preventDefault();
      }}
      className="ml-auto flex max-w-sm flex-col items-end gap-1.5"
    >
      <FormMessage state={state} />
      <input type="hidden" name="positionId" value={positionId} />
      <input
        name="reason"
        placeholder="Reason (internal)"
        aria-label={`Reason for closing ${symbol}`}
        className={cn(adminInput, "h-8 text-xs")}
        required
        minLength={5}
        maxLength={500}
      />
      <span className="flex gap-1.5">
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg px-2 py-1 text-xs text-muted">
          Cancel
        </button>
        <button disabled={pending} className="rounded-lg bg-down/20 px-3 py-1 text-xs font-semibold text-down">
          {pending ? "Closing…" : "Close at market"}
        </button>
      </span>
    </form>
  );
}
