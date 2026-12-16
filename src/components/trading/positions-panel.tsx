"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { BellRing, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { durationLabel, lotsError, remainingLabel, stopsError, type InstrumentSpec } from "@/lib/sim/calc";
import {
  cancelAlert,
  cancelPending,
  closeTrade,
  createAlert,
  modifyTrade,
  type TradeResult,
} from "@/app/(app)/trading/actions";
import { fmtLots, fmtPrice, fmtTime, fmtUsd, optNum, pnlClass, REASON_LABEL } from "./format";
import { Calculator } from "./calculator";
import type { LiveQuote, LiveState } from "@/server/sim/live";
import type { PositionView } from "@/server/sim/account";
import type { ClosedTrade } from "@/server/sim/reports";
import type { TerminalSettings } from "./order-panel";

type Tab = "positions" | "orders" | "closed" | "history" | "alerts" | "calculator";

const input =
  "tabular h-10 w-full min-w-0 rounded-xl border border-line-strong bg-surface px-3 text-sm outline-none focus:border-accent";

function Field({ k, v, className }: { k: string; v: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-xs text-subtle">{k}</dt>
      <dd className="tabular truncate text-sm">{v}</dd>
    </div>
  );
}

const SideBadge = ({ side }: { side: string }) => (
  <span
    className={cn(
      "rounded-md px-1.5 py-0.5 text-xs font-bold tracking-wide",
      side.startsWith("BUY") ? "bg-up/15 text-up" : "bg-down/15 text-down",
    )}
  >
    {side.replace("_", " ")}
  </span>
);

export function PositionsPanel({
  state,
  specs,
  quotes,
  settings,
  selected,
  now,
  initialTab,
  onResult,
}: {
  state: LiveState | null;
  specs: Map<string, InstrumentSpec>;
  quotes: Map<string, LiveQuote>;
  settings: TerminalSettings;
  selected: string;
  now: number;
  initialTab?: Tab;
  onResult: (r: TradeResult) => void;
}) {
  const [tab, setTab] = useState<Tab>(initialTab ?? "positions");
  const [closing, setClosing] = useState<PositionView | null>(null);
  const [modifying, setModifying] = useState<PositionView | null>(null);
  const [busy, startTransition] = useTransition();
  const positions = state?.positions ?? [];
  const orders = state?.orders ?? [];
  // Closed trades/history reload whenever the set of open positions or orders changes.
  const version = `${positions.map((p) => `${p.id}:${p.lots}`).join(",")}|${orders.map((o) => o.id).join(",")}`;

  const tabs: { id: Tab; label: string }[] = [
    { id: "positions", label: `Positions (${positions.length})` },
    ...(settings.pendingOrders || orders.length ? [{ id: "orders" as Tab, label: `Pending (${orders.length})` }] : []),
    { id: "closed", label: "Closed" },
    { id: "history", label: "History" },
    { id: "alerts", label: "Alerts" },
    { id: "calculator", label: "Calculator" },
  ];

  const run = (fn: () => Promise<TradeResult>) =>
    startTransition(async () => {
      onResult(await fn());
    });

  return (
    <section className="glass min-w-0 rounded-[var(--radius-card)]" aria-label="Trades">
      <div className="flex gap-1 overflow-x-auto border-b border-line px-3 pt-3" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              "shrink-0 rounded-t-xl border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors",
              tab === t.id ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="p-3 sm:p-4">
        {tab === "positions" && (
          <ul className="space-y-3" data-testid="open-positions">
            {positions.length === 0 && <Empty text="No open positions. Choose an instrument and press BUY or SELL." />}
            {positions.map((p) => {
              const spec = specs.get(p.symbol);
              const d = spec?.digits ?? 5;
              const remaining = p.expiresAt ? new Date(p.expiresAt).getTime() - now : null;
              return (
                <li key={p.id} className="rounded-2xl border border-line bg-surface p-4" data-position={p.id}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2">
                      <SideBadge side={p.side} />
                      <span className="font-semibold">{p.symbol}</span>
                      <span className="tabular text-sm text-muted">{fmtLots(p.lots)} lots</span>
                      {p.priceStatus !== "live" && <span className="text-xs text-warn">· price {p.priceStatus}</span>}
                    </div>
                    <div className="flex items-center gap-3">
                      <span
                        className={cn("tabular text-lg font-semibold", pnlClass(p.pnlUsd))}
                        data-testid="position-pnl"
                      >
                        {fmtUsd(p.pnlUsd, { sign: true })}
                      </span>
                      <button
                        type="button"
                        onClick={() => setModifying(p)}
                        className="rounded-full border border-line-strong px-3 py-1.5 text-xs font-semibold hover:bg-surface-strong"
                      >
                        Modify
                      </button>
                      <button
                        type="button"
                        onClick={() => setClosing(p)}
                        className="rounded-full bg-surface-strong px-3 py-1.5 text-xs font-semibold hover:brightness-125"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4 xl:grid-cols-6">
                    <Field k="Entry price" v={fmtPrice(p.openPrice, d)} />
                    <Field k="Current price" v={fmtPrice(p.currentPrice, d)} />
                    <Field
                      k="Stop loss"
                      v={p.stopLoss ? `${fmtPrice(p.stopLoss, d)}${p.trailingPoints ? " (trailing)" : ""}` : "—"}
                    />
                    <Field k="Take profit" v={p.takeProfit ? fmtPrice(p.takeProfit, d) : "—"} />
                    <Field k="Trade amount" v={fmtUsd(p.notionalUsd)} />
                    <Field k="Margin" v={fmtUsd(p.marginUsd)} />
                    <Field k="Opened" v={fmtTime(p.openedAt)} />
                    <Field k="Expiry" v={p.expiresAt ? fmtTime(p.expiresAt) : "Until closed"} />
                    <Field
                      k="Remaining"
                      v={
                        remaining === null ? (
                          "—"
                        ) : (
                          <span className={remaining < 60_000 ? "text-warn" : ""}>{remainingLabel(remaining)}</span>
                        )
                      }
                    />
                    <Field k="Commission" v={fmtUsd(p.commissionUsd)} />
                    {p.realizedPnlUsd !== 0 && (
                      <Field
                        k="Realised (partial closes)"
                        v={
                          <span className={pnlClass(p.realizedPnlUsd)}>{fmtUsd(p.realizedPnlUsd, { sign: true })}</span>
                        }
                      />
                    )}
                  </dl>
                </li>
              );
            })}
          </ul>
        )}

        {tab === "orders" && (
          <ul className="space-y-3" data-testid="pending-orders">
            {orders.length === 0 && <Empty text="No pending orders." />}
            {orders.map((o) => {
              const d = specs.get(o.symbol)?.digits ?? 5;
              const q = quotes.get(o.symbol);
              const cur = q && q.bid > 0 ? (o.type.startsWith("BUY") ? q.ask : q.bid) : null;
              return (
                <li key={o.id} className="rounded-2xl border border-line bg-surface p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <SideBadge side={o.type} />
                      <span className="font-semibold">{o.symbol}</span>
                      <span className="tabular text-sm text-muted">{fmtLots(o.lots)} lots</span>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => run(() => cancelPending(o.id))}
                      className="rounded-full bg-surface-strong px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                    >
                      Cancel order
                    </button>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4 xl:grid-cols-6">
                    <Field k="Order price" v={fmtPrice(o.price, d)} />
                    <Field k="Current price" v={fmtPrice(cur, d)} />
                    <Field k="Stop loss" v={o.stopLoss ? fmtPrice(o.stopLoss, d) : "—"} />
                    <Field k="Take profit" v={o.takeProfit ? fmtPrice(o.takeProfit, d) : "—"} />
                    <Field k="Duration after fill" v={durationLabel(o.durationSec)} />
                    <Field k="Valid until" v={o.expiresAt ? fmtTime(o.expiresAt) : "Cancelled"} />
                    <Field k="Placed" v={fmtTime(o.createdAt)} />
                  </dl>
                </li>
              );
            })}
          </ul>
        )}

        {tab === "closed" && <ClosedList version={version} />}
        {tab === "history" && <HistoryList version={version} />}
        {tab === "alerts" && <Alerts specs={specs} selected={selected} quotes={quotes} onResult={onResult} />}
        {tab === "calculator" && <Calculator specs={specs} quotes={quotes} selected={selected} />}
      </div>

      {closing && (
        <CloseDialog
          p={closing}
          spec={specs.get(closing.symbol)}
          partialAllowed={settings.partialClose}
          onCancel={() => setClosing(null)}
          onDone={(r) => {
            onResult(r);
            if (r.ok) setClosing(null);
          }}
        />
      )}
      {modifying && (
        <ModifyDialog
          p={modifying}
          spec={specs.get(modifying.symbol)}
          quote={quotes.get(modifying.symbol)}
          trailingAllowed={settings.trailingStops}
          onCancel={() => setModifying(null)}
          onDone={(r) => {
            onResult(r);
            if (r.ok) setModifying(null);
          }}
        />
      )}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <li className="rounded-2xl border border-dashed border-line-strong px-4 py-8 text-center text-sm text-muted">
      {text}
    </li>
  );
}

function useHistory<T>(kind: string, version: string, page: number) {
  const [data, setData] = useState<{ rows: T[]; hasNext?: boolean } | null>(null);
  const [error, setError] = useState(false);
  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/trading/history?kind=${kind}&page=${page}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      setData(await res.json());
      setError(false);
    } catch {
      setError(true);
    }
  }, [kind, page]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load, version]);
  return { data, error };
}

function Pager({ page, hasNext, setPage }: { page: number; hasNext?: boolean; setPage: (n: number) => void }) {
  if (page === 1 && !hasNext) return null;
  return (
    <div className="mt-3 flex justify-center gap-2 text-sm">
      <button
        type="button"
        disabled={page === 1}
        onClick={() => setPage(page - 1)}
        className="rounded-full border border-line px-3 py-1.5 disabled:opacity-40"
      >
        Newer
      </button>
      <button
        type="button"
        disabled={!hasNext}
        onClick={() => setPage(page + 1)}
        className="rounded-full border border-line px-3 py-1.5 disabled:opacity-40"
      >
        Older
      </button>
    </div>
  );
}

function ClosedList({ version }: { version: string }) {
  const [page, setPage] = useState(1);
  const { data, error } = useHistory<ClosedTrade>("closed", version, page);
  if (error) return <p className="text-sm text-down">Couldn&apos;t load closed trades.</p>;
  if (!data) return <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-muted" />;
  return (
    <>
      <ul className="space-y-3" data-testid="closed-trades">
        {data.rows.length === 0 && <Empty text="No closed trades yet." />}
        {data.rows.map((t) => (
          <li key={t.dealId} className="rounded-2xl border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <SideBadge side={t.side} />
                <span className="font-semibold">{t.symbol}</span>
                <span className="tabular text-sm text-muted">
                  {fmtLots(t.lots)} lots{t.partial ? " (partial)" : ""}
                </span>
              </div>
              <span className={cn("tabular text-lg font-semibold", pnlClass(t.profitUsd))}>
                {fmtUsd(t.profitUsd, { sign: true })}
              </span>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4 xl:grid-cols-6">
              <Field k="Entry price" v={fmtPrice(t.openPrice, t.digits)} />
              <Field k="Close price" v={fmtPrice(t.closePrice, t.digits)} />
              <Field k="Opened" v={fmtTime(t.openedAt)} />
              <Field k="Closed" v={fmtTime(t.closedAt)} />
              <Field k="Reason" v={t.reason ? REASON_LABEL[t.reason] : "—"} />
              <Field k="Commission" v={fmtUsd(t.commissionUsd)} />
            </dl>
          </li>
        ))}
      </ul>
      <Pager page={page} hasNext={data.hasNext} setPage={setPage} />
    </>
  );
}

type Deal = {
  id: string;
  symbol: string;
  digits: number;
  side: string;
  entry: "IN" | "OUT";
  lots: number;
  price: number;
  notionalUsd: number;
  commissionUsd: number;
  profitUsd: number;
  reason: string | null;
  createdAt: string;
};
type OrderRow = {
  id: string;
  symbol: string;
  digits: number;
  type: string;
  lots: number;
  price: number;
  status: string;
  fillPrice: number | null;
  note: string | null;
  createdAt: string;
  doneAt: string | null;
};

function HistoryList({ version }: { version: string }) {
  const [view, setView] = useState<"deals" | "orders">("deals");
  const [page, setPage] = useState(1);
  const deals = useHistory<Deal>("deals", version, page);
  const orders = useHistory<OrderRow>("orders", version, 1);
  const cur = view === "deals" ? deals : orders;
  return (
    <div>
      <div className="mb-3 inline-flex rounded-full border border-line p-0.5 text-xs font-semibold">
        {(["deals", "orders"] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            aria-pressed={view === v}
            className={cn("rounded-full px-3 py-1.5", view === v ? "bg-surface-strong" : "text-muted")}
          >
            {v === "deals" ? "Executions" : "Orders"}
          </button>
        ))}
      </div>
      {cur.error && <p className="text-sm text-down">Couldn&apos;t load history.</p>}
      {!cur.data && !cur.error && <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-muted" />}
      {view === "deals" && deals.data && (
        <>
          <ul className="divide-y divide-line rounded-2xl border border-line bg-surface" data-testid="deal-history">
            {deals.data.rows.length === 0 && <Empty text="No executions yet." />}
            {deals.data.rows.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <SideBadge side={d.side} />
                  <span className="font-medium">{d.symbol}</span>
                  <span className="text-muted">
                    {d.entry === "IN" ? "open" : "close"} {fmtLots(d.lots)} @ {fmtPrice(d.price, d.digits)}
                    {d.reason && d.entry === "OUT" ? ` · ${REASON_LABEL[d.reason]}` : ""}
                  </span>
                </span>
                <span className="flex items-center gap-4">
                  <span className="text-xs text-subtle">{fmtTime(d.createdAt)}</span>
                  <span
                    className={cn("tabular w-24 text-right", d.entry === "OUT" ? pnlClass(d.profitUsd) : "text-muted")}
                  >
                    {d.entry === "OUT"
                      ? fmtUsd(d.profitUsd, { sign: true })
                      : d.commissionUsd
                        ? `-${fmtUsd(d.commissionUsd)}`
                        : "$0.00"}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <Pager page={page} hasNext={deals.data.hasNext} setPage={setPage} />
        </>
      )}
      {view === "orders" && orders.data && (
        <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
          {orders.data.rows.length === 0 && <Empty text="No completed or cancelled orders yet." />}
          {orders.data.rows.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
              <span className="flex items-center gap-2">
                <SideBadge side={o.type} />
                <span className="font-medium">{o.symbol}</span>
                <span className="text-muted">
                  {fmtLots(o.lots)} @ {fmtPrice(o.price, o.digits)}
                </span>
              </span>
              <span className="text-xs text-muted">
                {o.status.toLowerCase()}
                {o.fillPrice ? ` at ${fmtPrice(o.fillPrice, o.digits)}` : ""} · {fmtTime(o.doneAt ?? o.createdAt)}
                {o.note && o.status === "REJECTED" ? ` · ${o.note}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type AlertRow = {
  id: string;
  symbol: string;
  digits: number;
  direction: "ABOVE" | "BELOW";
  price: number;
  status: string;
  triggeredAt: string | null;
  triggeredPrice: number | null;
};

function Alerts({
  specs,
  selected,
  quotes,
  onResult,
}: {
  specs: Map<string, InstrumentSpec>;
  selected: string;
  quotes: Map<string, LiveQuote>;
  onResult: (r: TradeResult) => void;
}) {
  const [v, setV] = useState(0);
  const { data } = useHistory<AlertRow>("alerts", String(v), 1);
  const [direction, setDirection] = useState<"ABOVE" | "BELOW">("ABOVE");
  const [price, setPrice] = useState("");
  const [busy, start] = useTransition();
  const spec = specs.get(selected);
  const q = quotes.get(selected);
  return (
    <div className="space-y-4">
      <form
        className="grid gap-3 rounded-2xl border border-line bg-surface p-4 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await createAlert({ symbol: selected, direction, price: Number(price) });
            onResult(r);
            if (r.ok) {
              setPrice("");
              setV((x) => x + 1);
            }
          });
        }}
      >
        <span className="flex items-center gap-2 text-sm font-semibold sm:pb-2.5">
          <BellRing className="h-4 w-4 text-accent" /> {selected}
        </span>
        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">When bid is</span>
          <select
            className={input}
            value={direction}
            onChange={(e) => setDirection(e.target.value as "ABOVE" | "BELOW")}
          >
            <option value="ABOVE">At or above</option>
            <option value="BELOW">At or below</option>
          </select>
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">Price</span>
          <input
            className={input}
            inputMode="decimal"
            required
            value={price}
            placeholder={q && q.bid > 0 && spec ? fmtPrice(q.bid, spec.digits) : ""}
            onChange={(e) => setPrice(e.target.value)}
          />
        </label>
        <button
          type="submit"
          disabled={busy || !price}
          className="bg-brand h-10 rounded-xl px-4 text-sm font-semibold text-white disabled:opacity-50"
        >
          Set alert
        </button>
      </form>
      <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
        {data && data.rows.length === 0 && (
          <Empty text="No price alerts yet. You'll get a notification when one triggers." />
        )}
        {data?.rows.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
            <span>
              <span className="font-medium">{a.symbol}</span>{" "}
              <span className="text-muted">
                {a.direction === "ABOVE" ? "≥" : "≤"} {fmtPrice(a.price, a.digits)}
              </span>
            </span>
            <span className="flex items-center gap-3 text-xs text-muted">
              {a.status === "TRIGGERED"
                ? `Triggered ${fmtTime(a.triggeredAt)} at ${fmtPrice(a.triggeredPrice, a.digits)}`
                : a.status.toLowerCase()}
              {a.status === "ACTIVE" && (
                <button
                  type="button"
                  aria-label={`Remove alert for ${a.symbol}`}
                  disabled={busy}
                  onClick={() =>
                    start(async () => {
                      onResult(await cancelAlert(a.id));
                      setV((x) => x + 1);
                    })
                  }
                  className="grid h-8 w-8 place-items-center rounded-full hover:bg-surface-strong"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Dialog({ title, onCancel, children }: { title: string; onCancel: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-6">
      <button
        type="button"
        aria-label="Cancel"
        onClick={onCancel}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative w-full max-w-md rounded-t-3xl border border-line-strong bg-bg-elevated p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] shadow-2xl sm:rounded-[var(--radius-card)] sm:pb-6"
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel"
            className="grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-surface"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function CloseDialog({
  p,
  spec,
  partialAllowed,
  onCancel,
  onDone,
}: {
  p: PositionView;
  spec: InstrumentSpec | undefined;
  partialAllowed: boolean;
  onCancel: () => void;
  onDone: (r: TradeResult) => void;
}) {
  const [lots, setLots] = useState(fmtLots(p.lots));
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const n = Number(lots);
  return (
    <Dialog title={`Close ${p.side} ${p.symbol}`} onCancel={onCancel}>
      <p className="text-sm text-muted">
        Closes at the live {p.side === "BUY" ? "bid" : "ask"} price when you confirm. Floating result now:{" "}
        <span className={pnlClass(p.pnlUsd)}>{fmtUsd(p.pnlUsd, { sign: true })}</span> (simulated).
      </p>
      {partialAllowed && spec && (
        <label className="mt-4 block">
          <span className="mb-1.5 block text-xs text-muted">Volume to close (of {fmtLots(p.lots)} lots)</span>
          <input className={input} inputMode="decimal" value={lots} onChange={(e) => setLots(e.target.value)} />
        </label>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-down">
          {error}
        </p>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          if (spec && n < p.lots) {
            const e = lotsError(n, { minLots: spec.minLots, maxLots: p.lots, lotStep: spec.lotStep });
            if (e) return setError(e);
          }
          start(async () => {
            const r = await closeTrade({ positionId: p.id, ...(n < p.lots ? { lots: n } : {}) });
            if (!r.ok) setError(r.error);
            onDone(r);
          });
        }}
        className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-surface-strong font-semibold hover:brightness-125 disabled:opacity-50"
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        {n < p.lots ? `Close ${fmtLots(n)} lots` : "Close position"}
      </button>
    </Dialog>
  );
}

function ModifyDialog({
  p,
  spec,
  quote,
  trailingAllowed,
  onCancel,
  onDone,
}: {
  p: PositionView;
  spec: InstrumentSpec | undefined;
  quote: LiveQuote | undefined;
  trailingAllowed: boolean;
  onCancel: () => void;
  onDone: (r: TradeResult) => void;
}) {
  const d = spec?.digits ?? 5;
  const [sl, setSl] = useState(p.stopLoss ? p.stopLoss.toFixed(d) : "");
  const [tp, setTp] = useState(p.takeProfit ? p.takeProfit.toFixed(d) : "");
  const [trail, setTrail] = useState(p.trailingPoints ? String(p.trailingPoints) : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const ref = quote && quote.bid > 0 ? (p.side === "BUY" ? quote.bid : quote.ask) : null;
  return (
    <Dialog title={`Modify ${p.side} ${p.symbol}`} onCancel={onCancel}>
      <p className="text-sm text-muted">
        Current {p.side === "BUY" ? "bid" : "ask"}: <span className="tabular">{fmtPrice(ref, d)}</span>. Leave a field
        empty to remove it.
      </p>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">Stop loss</span>
          <input className={input} inputMode="decimal" value={sl} onChange={(e) => setSl(e.target.value)} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">Take profit</span>
          <input className={input} inputMode="decimal" value={tp} onChange={(e) => setTp(e.target.value)} />
        </label>
        {trailingAllowed && (
          <label className="col-span-2 block">
            <span className="mb-1.5 block text-xs text-muted">Trailing stop (points)</span>
            <input
              className={input}
              inputMode="numeric"
              placeholder="Off"
              value={trail}
              onChange={(e) => setTrail(e.target.value)}
            />
          </label>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-down">
          {error}
        </p>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          const s = optNum(sl);
          const t = optNum(tp);
          const tr = optNum(trail);
          if ([s, t, tr].some((x) => Number.isNaN(x))) return setError("Check the prices you entered.");
          if (ref !== null && tr === null) {
            const e = stopsError(p.side, ref, s, t);
            if (e) return setError(e);
          }
          start(async () => {
            const r = await modifyTrade({ positionId: p.id, stopLoss: s, takeProfit: t, trailingPoints: tr });
            if (!r.ok) setError(r.error);
            onDone(r);
          });
        }}
        className="bg-brand mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl font-semibold text-white disabled:opacity-50"
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        Save changes
      </button>
    </Dialog>
  );
}
