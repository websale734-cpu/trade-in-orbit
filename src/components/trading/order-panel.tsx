"use client";

import { useState, useTransition } from "react";
import { Loader2, Minus, Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  durationLabel,
  lotsError,
  lotsForAmount,
  marginUsd,
  notionalUsd,
  pendingPriceError,
  pointValueUsd,
  snapLots,
  stopsError,
  orderSide,
  type InstrumentSpec,
  type Side,
} from "@/lib/sim/calc";
import { openTrade, placeOrder, type TradeResult } from "@/app/(app)/trading/actions";
import { fmtLots, fmtPrice, fmtUsd, newKey, optNum, ORDER_TYPE_LABEL } from "./format";
import type { LiveQuote } from "@/server/sim/live";
import type { AccountMetrics } from "@/server/sim/account";

export type TerminalSettings = {
  durations: number[];
  allowNoExpiry: boolean;
  pendingOrders: boolean;
  trailingStops: boolean;
  partialClose: boolean;
  timeframes: string[];
};

type PendingType = "BUY_LIMIT" | "SELL_LIMIT" | "BUY_STOP" | "SELL_STOP";
const VALIDITY: { label: string; sec: number | null }[] = [
  { label: "Good till cancelled", sec: null },
  { label: "1 hour", sec: 3_600 },
  { label: "4 hours", sec: 14_400 },
  { label: "1 day", sec: 86_400 },
  { label: "1 week", sec: 604_800 },
];

const input =
  "tabular h-11 w-full min-w-0 rounded-xl border border-line-strong bg-surface px-3 text-sm outline-none focus:border-accent";
const label = "mb-1.5 block text-xs font-medium text-muted";

type Draft = {
  kind: "market" | "pending";
  side: Side;
  type?: PendingType;
  lots: number;
  price: number;
  sl: number | null;
  tp: number | null;
  trailing: number | null;
  durationSec: number | null;
  validForSec: number | null;
  key: string;
};

export function OrderPanel({
  spec,
  quote,
  rate,
  metrics,
  settings,
  blocked,
  onResult,
  className,
}: {
  spec: InstrumentSpec;
  quote: LiveQuote | undefined;
  rate: number | null;
  metrics: AccountMetrics | null;
  settings: TerminalSettings;
  /** Why the customer can't open trades right now (account or platform), if so. */
  blocked: string | null;
  onResult: (r: TradeResult) => void;
  className?: string;
}) {
  const [kind, setKind] = useState<"market" | "pending">("market");
  const [mode, setMode] = useState<"lots" | "amount">("lots");
  const [lotsText, setLotsText] = useState(String(spec.minLots));
  const [amountText, setAmountText] = useState("1000");
  const [slText, setSlText] = useState("");
  const [tpText, setTpText] = useState("");
  const [trailText, setTrailText] = useState("");
  const [duration, setDuration] = useState<string>(
    settings.allowNoExpiry ? "none" : String(settings.durations[0] ?? "none"),
  );
  const [ptype, setPtype] = useState<PendingType>("BUY_LIMIT");
  const [priceText, setPriceText] = useState("");
  const [validity, setValidity] = useState<string>("gtc");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [lastSymbol, setLastSymbol] = useState(spec.symbol);

  // Reset per-instrument inputs when the symbol changes (state adjusted during render, no effect).
  if (lastSymbol !== spec.symbol) {
    setLastSymbol(spec.symbol);
    setLotsText(String(spec.minLots));
    setSlText("");
    setTpText("");
    setTrailText("");
    setPriceText("");
    setDraft(null);
    setError(null);
  }

  const has = !!quote && quote.bid > 0;
  const refPrice = has ? (quote.bid + quote.ask) / 2 : 0;
  const lots =
    mode === "lots" ? Number(lotsText) : has && rate ? lotsForAmount(Number(amountText) || 0, spec, refPrice, rate) : 0;
  const lotsErr = lotsError(lots, spec);
  const sl = optNum(slText);
  const tp = optNum(tpText);
  const trailing = optNum(trailText);
  const pendingPrice = optNum(priceText);
  const durationSec = duration === "none" ? null : Number(duration);
  const validForSec = validity === "gtc" ? null : Number(validity);

  const notional = has && rate && !lotsErr ? notionalUsd(lots, spec.contractSize, refPrice, rate) : null;
  const margin = notional !== null ? marginUsd(notional, spec.leverage) : null;
  const commission = !lotsErr ? lots * spec.commissionPerLot : null;
  const pointValue = rate && !lotsErr ? pointValueUsd(lots, spec, rate) : null;

  const stepLots = (dir: 1 | -1) => {
    const cur = Number(lotsText) || 0;
    const next = Math.max(spec.minLots, snapLots(cur + dir * spec.lotStep, spec));
    setLotsText(fmtLots(next));
  };

  function validate(side: Side, isPending: boolean): string | null {
    if (blocked) return blocked;
    if (!has || !quote) return "No price available for this instrument right now.";
    if (!quote.tradable) return quote.reason ?? "This instrument can't be traded right now.";
    if (lotsErr) return lotsErr;
    if ([sl, tp, trailing, ...(isPending ? [pendingPrice] : [])].some((v) => Number.isNaN(v)))
      return "Check the prices you entered.";
    if (trailing !== null && (!Number.isInteger(trailing) || trailing < 1))
      return "Trailing distance is a whole number of points.";
    if (isPending) {
      if (pendingPrice === null) return "Enter the order price.";
      const e = pendingPriceError(ptype, pendingPrice, quote);
      if (e) return e;
      return stopsError(side, pendingPrice, sl, tp);
    }
    return stopsError(side, side === "BUY" ? quote.bid : quote.ask, sl, tp);
  }

  function review(side: Side, isPending: boolean) {
    const err = validate(side, isPending);
    setError(err);
    if (err) return;
    setDraft({
      kind: isPending ? "pending" : "market",
      side,
      type: isPending ? ptype : undefined,
      lots,
      price: isPending ? pendingPrice! : side === "BUY" ? quote!.ask : quote!.bid,
      sl,
      tp,
      trailing,
      durationSec,
      validForSec,
      key: newKey(),
    });
  }

  function confirm() {
    if (!draft) return;
    const d = draft;
    startTransition(async () => {
      const r =
        d.kind === "market"
          ? await openTrade({
              symbol: spec.symbol,
              side: d.side,
              lots: d.lots,
              durationSec: d.durationSec,
              idempotencyKey: d.key,
              expectedPrice: d.price,
              stopLoss: d.sl,
              takeProfit: d.tp,
              trailingPoints: d.trailing,
            })
          : await placeOrder({
              symbol: spec.symbol,
              type: d.type,
              lots: d.lots,
              price: d.price,
              durationSec: d.durationSec,
              validForSec: d.validForSec,
              idempotencyKey: d.key,
              stopLoss: d.sl,
              takeProfit: d.tp,
              trailingPoints: d.trailing,
            });
      onResult(r);
      if (r.ok) setDraft(null);
      else setError(r.error);
    });
  }

  const durationOptions = [
    ...(settings.allowNoExpiry ? [{ v: "none", l: "Until closed" }] : []),
    ...settings.durations.map((s) => ({ v: String(s), l: durationLabel(s) })),
  ];

  return (
    <section className={cn("glass min-w-0 rounded-[var(--radius-card)] p-4 sm:p-5", className)} aria-label="New order">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="font-semibold">New order · {spec.symbol}</h2>
        {settings.pendingOrders && (
          <div
            className="inline-flex rounded-full border border-line bg-surface p-0.5 text-xs font-semibold"
            role="tablist"
          >
            {(["market", "pending"] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={kind === k}
                onClick={() => {
                  setKind(k);
                  setError(null);
                }}
                className={cn("rounded-full px-3 py-1.5", kind === k ? "bg-surface-strong text-fg" : "text-muted")}
              >
                {k === "market" ? "Market" : "Pending"}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-4">
        {/* Volume */}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className={cn(label, "mb-0")}>Volume</span>
            <div className="inline-flex rounded-full border border-line p-0.5 text-xs">
              {(["lots", "amount"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  aria-pressed={mode === m}
                  className={cn("rounded-full px-2.5 py-1", mode === m ? "bg-surface-strong text-fg" : "text-muted")}
                >
                  {m === "lots" ? "Lots" : "Amount $"}
                </button>
              ))}
            </div>
          </div>
          {mode === "lots" ? (
            <div className="flex gap-2">
              <button
                type="button"
                aria-label="Decrease volume"
                onClick={() => stepLots(-1)}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-line-strong bg-surface"
              >
                <Minus className="h-4 w-4" />
              </button>
              <input
                inputMode="decimal"
                aria-label="Volume in lots"
                className={cn(input, "text-center")}
                value={lotsText}
                onChange={(e) => setLotsText(e.target.value)}
              />
              <button
                type="button"
                aria-label="Increase volume"
                onClick={() => stepLots(1)}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-line-strong bg-surface"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <input
              inputMode="decimal"
              aria-label="Trade amount in simulated USD"
              className={input}
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
            />
          )}
          <p className="mt-1.5 text-xs text-subtle">
            {mode === "amount" ? `= ${fmtLots(lots)} lots · ` : ""}1 lot = {spec.contractSize.toLocaleString("en-US")}{" "}
            {unitLabel(spec)} · min {spec.minLots}, step {spec.lotStep}
          </p>
        </div>

        {kind === "pending" && (
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className={label}>Order type</span>
              <select className={input} value={ptype} onChange={(e) => setPtype(e.target.value as PendingType)}>
                {(Object.keys(ORDER_TYPE_LABEL) as PendingType[]).map((t) => (
                  <option key={t} value={t}>
                    {ORDER_TYPE_LABEL[t]}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className={label}>Price</span>
              <input
                inputMode="decimal"
                className={input}
                placeholder={has ? fmtPrice(ptype.startsWith("BUY") ? quote!.ask : quote!.bid, spec.digits) : ""}
                value={priceText}
                onChange={(e) => setPriceText(e.target.value)}
              />
            </label>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className={label}>Stop loss</span>
            <input
              inputMode="decimal"
              className={input}
              placeholder="Optional"
              value={slText}
              onChange={(e) => setSlText(e.target.value)}
            />
          </label>
          <label className="block">
            <span className={label}>Take profit</span>
            <input
              inputMode="decimal"
              className={input}
              placeholder="Optional"
              value={tpText}
              onChange={(e) => setTpText(e.target.value)}
            />
          </label>
          {settings.trailingStops && (
            <label className="block">
              <span className={label}>Trailing stop (points)</span>
              <input
                inputMode="numeric"
                className={input}
                placeholder="Off"
                value={trailText}
                onChange={(e) => setTrailText(e.target.value)}
              />
            </label>
          )}
          <label className={cn("block", !settings.trailingStops && "col-span-2")}>
            <span className={label}>Duration</span>
            <select className={input} value={duration} onChange={(e) => setDuration(e.target.value)}>
              {durationOptions.map((o) => (
                <option key={o.v} value={o.v}>
                  {o.l}
                </option>
              ))}
            </select>
          </label>
          {kind === "pending" && (
            <label className="col-span-2 block">
              <span className={label}>Order valid for</span>
              <select className={input} value={validity} onChange={(e) => setValidity(e.target.value)}>
                {VALIDITY.map((v) => (
                  <option key={v.label} value={v.sec === null ? "gtc" : String(v.sec)}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-xl border border-line bg-surface p-3 text-xs">
          <dt className="text-muted">Trade amount</dt>
          <dd className="tabular text-right">{fmtUsd(notional)}</dd>
          <dt className="text-muted">Margin required (1:{spec.leverage})</dt>
          <dd className="tabular text-right">{fmtUsd(margin)}</dd>
          <dt className="text-muted">Commission</dt>
          <dd className="tabular text-right">{fmtUsd(commission)}</dd>
          <dt className="text-muted">Value of 1 point</dt>
          <dd className="tabular text-right">
            {pointValue === null ? "—" : `$${pointValue.toFixed(pointValue < 1 ? 4 : 2)}`}
          </dd>
          <dt className="text-muted">Free margin</dt>
          <dd className="tabular text-right">{fmtUsd(metrics?.freeMargin)}</dd>
        </dl>

        {error && (
          <p role="alert" className="rounded-xl border border-down/30 bg-down/10 px-3 py-2 text-sm text-down">
            {error}
          </p>
        )}

        {kind === "market" ? (
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => review("SELL", false)}
              className="flex min-h-14 flex-col items-center justify-center rounded-xl bg-down px-2 py-2 font-semibold text-white transition active:scale-[0.98] disabled:opacity-50"
              disabled={pending}
            >
              <span className="text-sm">SELL</span>
              <span className="tabular text-xs opacity-90">{has ? fmtPrice(quote!.bid, spec.digits) : "—"}</span>
            </button>
            <button
              type="button"
              onClick={() => review("BUY", false)}
              className="flex min-h-14 flex-col items-center justify-center rounded-xl bg-up px-2 py-2 font-semibold text-white transition active:scale-[0.98] disabled:opacity-50"
              disabled={pending}
            >
              <span className="text-sm">BUY</span>
              <span className="tabular text-xs opacity-90">{has ? fmtPrice(quote!.ask, spec.digits) : "—"}</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => review(orderSide(ptype), true)}
            disabled={pending}
            className="bg-brand min-h-12 w-full rounded-xl px-4 font-semibold text-white disabled:opacity-50"
          >
            Place {ORDER_TYPE_LABEL[ptype].toLowerCase()} order
          </button>
        )}
        <p className="text-center text-xs text-subtle">Simulated trading · no real money is used</p>
      </div>

      {draft && (
        <ConfirmDialog
          spec={spec}
          draft={draft}
          pending={pending}
          margin={margin}
          commission={commission}
          onCancel={() => setDraft(null)}
          onConfirm={confirm}
        />
      )}
    </section>
  );
}

/** What one lot is made of, e.g. "100,000 units", "100 oz", "1 share". */
function unitLabel(spec: InstrumentSpec) {
  const one = spec.contractSize === 1;
  switch (spec.category) {
    case "FOREX":
      return `${spec.symbol.slice(0, 3)}`;
    case "METAL":
      return "oz";
    case "STOCK":
      return one ? "share" : "shares";
    case "INDEX":
      return "USD per index point";
    default:
      return `${spec.symbol.replace(/USD$/, "")}`;
  }
}

function ConfirmDialog({
  spec,
  draft,
  pending,
  margin,
  commission,
  onCancel,
  onConfirm,
}: {
  spec: InstrumentSpec;
  draft: Draft;
  pending: boolean;
  margin: number | null;
  commission: number | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const title =
    draft.kind === "market"
      ? `${draft.side} ${fmtLots(draft.lots)} ${spec.symbol}`
      : `${ORDER_TYPE_LABEL[draft.type!]} ${fmtLots(draft.lots)} ${spec.symbol}`;
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-6" role="presentation">
      <button
        type="button"
        aria-label="Cancel"
        onClick={onCancel}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-order-title"
        className="relative w-full max-w-md rounded-t-3xl border border-line-strong bg-bg-elevated p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] shadow-2xl sm:rounded-[var(--radius-card)] sm:pb-6"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold tracking-wider text-warn">SIMULATED ORDER</p>
            <h2 id="confirm-order-title" className="mt-1 text-lg font-semibold">
              Confirm {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel"
            className="grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-surface"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted">{draft.kind === "market" ? "Price (approx.)" : "Order price"}</dt>
          <dd className="tabular text-right">{fmtPrice(draft.price, spec.digits)}</dd>
          <dt className="text-muted">Stop loss</dt>
          <dd className="tabular text-right">{draft.sl === null ? "None" : fmtPrice(draft.sl, spec.digits)}</dd>
          <dt className="text-muted">Take profit</dt>
          <dd className="tabular text-right">{draft.tp === null ? "None" : fmtPrice(draft.tp, spec.digits)}</dd>
          <dt className="text-muted">Trailing stop</dt>
          <dd className="tabular text-right">{draft.trailing === null ? "Off" : `${draft.trailing} points`}</dd>
          <dt className="text-muted">Duration</dt>
          <dd className="text-right">{durationLabel(draft.durationSec)}</dd>
          {draft.kind === "pending" && (
            <>
              <dt className="text-muted">Order valid</dt>
              <dd className="text-right">
                {draft.validForSec === null ? "Until cancelled" : durationLabel(draft.validForSec)}
              </dd>
            </>
          )}
          <dt className="text-muted">Margin</dt>
          <dd className="tabular text-right">{fmtUsd(margin)}</dd>
          <dt className="text-muted">Commission</dt>
          <dd className="tabular text-right">{fmtUsd(commission)}</dd>
        </dl>
        <p className="mt-4 text-xs leading-relaxed text-muted">
          {draft.kind === "market"
            ? "Executes at the live server price when you confirm (refused if it moved more than 0.5% against you). Simulated funds only."
            : "Fills automatically when the market reaches your price. Simulated funds only."}
        </p>
        <div className="mt-6 grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-12 rounded-xl border border-line-strong bg-surface font-semibold"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={pending}
            className={cn(
              "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl font-semibold text-white disabled:opacity-60",
              draft.kind === "pending" ? "bg-brand" : draft.side === "BUY" ? "bg-up" : "bg-down",
            )}
          >
            {pending && <Loader2 className="h-4 w-4 animate-spin" />}
            Confirm
          </button>
        </div>
      </div>
    </div>
  );
}
