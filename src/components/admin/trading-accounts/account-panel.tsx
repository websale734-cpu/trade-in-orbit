"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, Pencil } from "lucide-react";
import { FormMessage } from "@/components/ui/form";
import { ActionForm } from "@/components/admin/action-form";
import { adminButton, adminInput } from "@/components/admin/styles";
import { closeSimPosition, setSimStatus } from "@/app/admin/trading/actions";
import { correctTrade, editFigure } from "@/app/admin/trading-accounts/actions";
import { EDITABLE_FIGURES, FIGURE_MODES, type EditableFigure, type FigureMode } from "@/lib/sim/activity";
import { cn } from "@/lib/utils";
import { useAdminMetrics, usd, tone, levelText, type AdminLive } from "./use-admin-metrics";

export type TradeOption = { id: string; ref: string; label: string; realizedPnl: number; closedAt: string };

type Panel = { kind: "figure"; field: EditableFigure } | { kind: "trade" } | { kind: "info"; text: string } | null;

/**
 * One customer's simulated trading account as shown on their Account &
 * Statements page, live, with an Edit control for every figure:
 *  - balance, equity, available funds and free margin: set / increase /
 *    decrease, recorded as an admin credit or debit;
 *  - used margin and unrealised P/L: change by closing positions at market;
 *  - realised P/L: a trade correction, shown separately from the trade result;
 *  - trading volume: executed trades only.
 */
export function AccountPanel({
  userId,
  initial,
  trades,
  canAdjust,
  canManage,
}: {
  userId: string;
  initial: AdminLive;
  trades: TradeOption[];
  canAdjust: boolean;
  canManage: boolean;
}) {
  const router = useRouter();
  const { data, error, refresh } = useAdminMetrics(initial, { user: userId });
  const m = data.metrics[userId];
  const t = data.totals?.[userId];
  const positions = data.positions[userId] ?? [];
  const [panel, setPanel] = useState<Panel>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const afterChange = (msg?: string) => {
    setPanel(null);
    if (msg) setNotice(msg);
    void refresh();
    router.refresh();
  };
  const toggle = (p: NonNullable<Panel>) =>
    setPanel((cur) => (cur && JSON.stringify(cur) === JSON.stringify(p) ? null : p));

  type Card = {
    key: string;
    label: string;
    value: string;
    cls?: string;
    hint: string;
    edit?: NonNullable<Panel>;
    editLabel?: string;
  };
  const cards: Card[] = [
    {
      key: "balance",
      label: "Account balance",
      value: usd(m.balance),
      hint: "Settled simulated money",
      edit: { kind: "figure", field: "balance" },
    },
    {
      key: "equity",
      label: "Account equity",
      value: usd(m.equity),
      hint: "Balance + floating P/L",
      edit: { kind: "figure", field: "equity" },
    },
    {
      key: "available",
      label: "Available funds",
      value: usd(m.available),
      hint: "Balance not held as margin",
      edit: { kind: "figure", field: "available" },
    },
    {
      key: "free-margin",
      label: "Free margin",
      value: usd(m.freeMargin),
      cls: m.freeMargin < 0 ? "text-down" : "",
      hint: m.marginLevel === null ? "No margin in use" : `Margin level ${levelText(m.marginLevel)}`,
      edit: { kind: "figure", field: "freeMargin" },
    },
    {
      key: "used-margin",
      label: "Used margin",
      value: usd(m.usedMargin),
      hint: `${m.openPositions} open position${m.openPositions === 1 ? "" : "s"}`,
      edit: {
        kind: "info",
        text: "Used margin is the margin held by open positions. It goes down when positions are closed or partly closed at the market price; use the Close button on a position below.",
      },
      editLabel: "Manage",
    },
    {
      key: "volume",
      label: "Total trading volume",
      value: t ? usd(t.volumeUsd) : "…",
      hint: t ? `${t.opened} trades opened · ${t.closes} closes` : "",
    },
    {
      key: "realised",
      label: "Realised profit/loss",
      value: t ? usd(t.realizedNet) : "…",
      cls: t ? tone(t.realizedNet) : "",
      hint: t
        ? `After ${usd(t.commissions)} commission${t.tradeCorrections ? ` · corrections ${usd(t.tradeCorrections)}` : ""}`
        : "",
      edit: { kind: "trade" },
      editLabel: "Correct",
    },
    {
      key: "unrealised",
      label: "Unrealised profit/loss",
      value: usd(m.unrealized),
      cls: tone(m.unrealized),
      hint: "Open positions at current prices",
      edit: {
        kind: "info",
        text: "Unrealised P/L is open positions valued at live market prices. It becomes realised when a position is closed; use the Close button on a position below (closing happens at the market price).",
      },
      editLabel: "Manage",
    },
  ];

  return (
    <section className="glass min-w-0 space-y-5 rounded-2xl p-5" data-testid="account-panel" id="figures">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          Account figures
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

      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => {
          const active = panel && c.edit && JSON.stringify(panel) === JSON.stringify(c.edit);
          const editable = c.edit && (c.edit.kind === "info" ? canManage : canAdjust);
          return (
            <div
              key={c.key}
              className={cn("rounded-xl border bg-surface p-3", active ? "border-accent" : "border-line")}
              data-testid={`metric-${c.key}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted">{c.label}</span>
                {editable ? (
                  <button
                    type="button"
                    onClick={() => toggle(c.edit!)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline"
                    aria-expanded={!!active}
                    data-testid={`edit-${c.key}`}
                  >
                    <Pencil className="h-3 w-3" />
                    {active ? "Cancel" : (c.editLabel ?? "Edit")}
                  </button>
                ) : (
                  !c.edit && (
                    <Lock
                      className="h-3 w-3 text-subtle"
                      aria-label="From executed trades, not editable"
                      data-testid={`locked-${c.key}`}
                    />
                  )
                )}
              </div>
              <div className={cn("tabular mt-0.5 text-lg font-semibold", c.cls)} data-field={c.key}>
                {c.value}
              </div>
              <div className="mt-0.5 text-[11px] text-subtle">{c.hint}</div>
            </div>
          );
        })}
      </div>

      {notice && !panel && (
        <p role="status" className="rounded-lg bg-up/10 px-3 py-2 text-sm text-up" data-testid="balance-notice">
          {notice} The customer&apos;s page shows it within a few seconds.
        </p>
      )}

      {panel?.kind === "figure" && canAdjust && (
        <FigureForm
          key={panel.field}
          userId={userId}
          field={panel.field}
          current={{ balance: m.balance, equity: m.equity, available: m.available, freeMargin: m.freeMargin }}
          usedMargin={m.usedMargin}
          onCancel={() => setPanel(null)}
          onDone={afterChange}
        />
      )}
      {panel?.kind === "trade" && canAdjust && (
        <TradeCorrectionForm userId={userId} trades={trades} onCancel={() => setPanel(null)} onDone={afterChange} />
      )}
      {panel?.kind === "info" && (
        <p className="max-w-2xl rounded-xl border border-line p-4 text-sm text-muted" data-testid="figure-info">
          {panel.text}
        </p>
      )}

      <p className="text-xs text-subtle">
        Every change is a recorded credit, debit or correction with a reason, shown on the customer&apos;s Account
        activity and statements. Trading results (realised profit/loss, volume, trade counts) come only from executed
        trades; corrections are shown separately next to them.
      </p>

      <div id="positions">
        <h3 className="text-sm font-semibold">Open positions ({positions.length})</h3>
        {positions.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No open positions.</p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm" data-testid="admin-open-positions">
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
                      {canManage && (
                        <ClosePosition
                          positionId={p.id}
                          symbol={p.symbol}
                          lots={p.lots}
                          onDone={(msg) => afterChange(msg)}
                        />
                      )}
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

function useDone(state: { message?: string; error?: string } | undefined, onDone: (msg: string) => void) {
  useEffect(() => {
    if (state?.message) onDone(state.message);
    // Only react to a new result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
}

function FigureForm({
  userId,
  field,
  current,
  usedMargin,
  onCancel,
  onDone,
}: {
  userId: string;
  field: EditableFigure;
  current: Record<EditableFigure, number>;
  usedMargin: number;
  onCancel: () => void;
  onDone: (message: string) => void;
}) {
  const [state, action, pending] = useActionState(editFigure, undefined);
  const [mode, setMode] = useState<FigureMode>("set");
  const [value, setValue] = useState(mode === "set" ? current[field].toFixed(2) : "");
  useDone(state, onDone);
  const v = Number(value.replace(/[,$\s]/g, ""));
  const now = current[field];
  const diff = !value.trim() || !Number.isFinite(v) ? null : mode === "set" ? v - now : mode === "increase" ? v : -v;
  const label = EDITABLE_FIGURES[field];
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (pending) e.preventDefault();
      }}
      className={cn("max-w-xl space-y-3 rounded-xl border border-accent/40 p-4", pending && "opacity-60")}
      data-testid="figure-form"
    >
      <h3 className="text-sm font-semibold">Edit {label.toLowerCase()}</h3>
      <FormMessage state={state} />
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="field" value={field} />
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <label className="block">
          <span className="mb-1 block text-xs text-muted">Change</span>
          <select
            name="mode"
            value={mode}
            onChange={(e) => {
              const next = e.target.value as FigureMode;
              setMode(next);
              setValue(next === "set" ? now.toFixed(2) : "");
            }}
            className={adminInput}
          >
            {(Object.keys(FIGURE_MODES) as FigureMode[]).map((k) => (
              <option key={k} value={k}>
                {FIGURE_MODES[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-muted">
            {mode === "set" ? `New ${label.toLowerCase()}` : "Amount"} (simulated USD)
          </span>
          <input
            name="value"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className={adminInput}
            inputMode="decimal"
            required
          />
        </label>
      </div>
      <p className="text-xs text-muted" data-testid="figure-preview">
        Now {usd(now)}.{" "}
        {diff === null || Math.round(diff * 100) === 0
          ? "Enter a different value."
          : `Recorded as a ${diff > 0 ? "credit" : "debit"} of ${usd(Math.abs(diff))} to the balance (not trading profit or loss), giving ${usd(now + diff)}.`}
        {field === "equity" || field === "freeMargin"
          ? " Includes floating P/L at live prices, so it keeps moving with the market."
          : ""}
        {usedMargin > 0 ? ` The balance can't go below the ${usd(usedMargin)} held as margin.` : ""}
      </p>
      <label className="block">
        <span className="mb-1 block text-xs text-muted">Adjustment reason (internal, required)</span>
        <input name="reason" className={adminInput} required minLength={5} maxLength={500} />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs text-muted">Description shown to the customer (optional)</span>
        <input
          name="note"
          placeholder="Simulated funds added by Trade In Orbit"
          className={adminInput}
          maxLength={160}
        />
      </label>
      <div className="flex gap-2">
        <button className={cn(adminButton, "bg-brand text-white")} disabled={pending}>
          {pending ? "Saving…" : "Save changes"}
        </button>
        <button type="button" onClick={onCancel} className={cn(adminButton, "bg-surface-strong")}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function TradeCorrectionForm({
  userId,
  trades,
  onCancel,
  onDone,
}: {
  userId: string;
  trades: TradeOption[];
  onCancel: () => void;
  onDone: (message: string) => void;
}) {
  const [state, action, pending] = useActionState(correctTrade, undefined);
  useDone(state, onDone);
  if (trades.length === 0)
    return (
      <p className="rounded-xl border border-line p-4 text-sm text-muted" data-testid="trade-correction-form">
        No closed trades to correct yet. Realised profit/loss comes only from closed trades.
      </p>
    );
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (pending) e.preventDefault();
      }}
      className={cn("max-w-xl space-y-3 rounded-xl border border-accent/40 p-4", pending && "opacity-60")}
      data-testid="trade-correction-form"
    >
      <h3 className="text-sm font-semibold">Trade correction</h3>
      <p className="text-xs text-muted">
        For a trade that settled wrongly. The trade&apos;s own result stays as executed; the correction is a separate
        entry linked to it, shown to the customer as &ldquo;Trade correction&rdquo; with your reason.
      </p>
      <FormMessage state={state} />
      <input type="hidden" name="userId" value={userId} />
      <label className="block">
        <span className="mb-1 block text-xs text-muted">Trade</span>
        <select name="positionId" className={adminInput} required>
          {trades.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label} · {t.ref} · result {usd(t.realizedPnl)}
            </option>
          ))}
        </select>
      </label>
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <label className="block">
          <span className="mb-1 block text-xs text-muted">Direction</span>
          <select name="direction" className={adminInput} defaultValue="credit">
            <option value="credit">Credit (+)</option>
            <option value="debit">Debit (−)</option>
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-muted">Amount (simulated USD)</span>
          <input name="amount" className={adminInput} inputMode="decimal" required />
        </label>
      </div>
      <label className="block">
        <span className="mb-1 block text-xs text-muted">Reason (shown to the customer)</span>
        <input name="reason" className={adminInput} required minLength={5} maxLength={300} />
      </label>
      <div className="flex gap-2">
        <button className={cn(adminButton, "bg-brand text-white")} disabled={pending}>
          {pending ? "Saving…" : "Save correction"}
        </button>
        <button type="button" onClick={onCancel} className={cn(adminButton, "bg-surface-strong")}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ClosePosition({
  positionId,
  symbol,
  lots,
  onDone,
}: {
  positionId: string;
  symbol: string;
  lots: number;
  onDone: (msg: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(closeSimPosition, undefined);
  useDone(state, onDone);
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
      <span className="flex gap-1.5">
        <input
          name="lots"
          placeholder={`Lots (all ${lots})`}
          aria-label={`Lots of ${symbol} to close (empty closes all)`}
          className={cn(adminInput, "h-8 w-28 text-xs")}
          inputMode="decimal"
        />
        <input
          name="reason"
          placeholder="Reason (internal)"
          aria-label={`Reason for closing ${symbol}`}
          className={cn(adminInput, "h-8 text-xs")}
          required
          minLength={5}
          maxLength={500}
        />
      </span>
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
