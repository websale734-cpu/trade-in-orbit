"use client";

import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, CheckCircle2, WifiOff, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { CATEGORY_LABELS, usdRate, type InstrumentSpec } from "@/lib/sim/calc";
import { toggleFavorite, type TradeResult } from "@/app/(app)/trading/actions";
import { MarketWatch, QuoteStatus } from "./market-watch";
import { OrderPanel, type TerminalSettings } from "./order-panel";
import { PositionsPanel } from "./positions-panel";
import { TerminalChart, type ChartLine, type Indicators } from "./terminal-chart";
import { fmtPct, fmtPrice, fmtUsd, pnlClass } from "./format";
import { useLive, useNow } from "./use-live";
import type { LiveQuote, LiveState } from "@/server/sim/live";
import type { CandleTimeframe } from "@/server/market-data/types";

type View = "quotes" | "chart" | "trade" | "positions";
const TF_LABEL: Record<string, string> = {
  "1m": "M1",
  "5m": "M5",
  "15m": "M15",
  "30m": "M30",
  "1h": "H1",
  "4h": "H4",
  "1d": "D1",
};

export function Terminal({
  instruments,
  initial,
  initialFavorites,
  settings,
}: {
  instruments: InstrumentSpec[];
  initial: LiveState;
  initialFavorites: string[];
  settings: TerminalSettings;
}) {
  const params = useSearchParams();
  const router = useRouter();
  const specs = useMemo(() => new Map(instruments.map((i) => [i.symbol, i])), [instruments]);
  const requested = params.get("symbol");
  const [selected, setSelected] = useState(
    requested && specs.has(requested)
      ? requested
      : (instruments.find((i) => i.symbol === "EURUSD") ?? instruments[0]).symbol,
  );
  const [tf, setTf] = useState<CandleTimeframe>(
    (settings.timeframes.includes("15m") ? "15m" : settings.timeframes[0]) as CandleTimeframe,
  );
  const [ind, setInd] = useState<Indicators>({ ma20: true, ma50: false, rsi: false, macd: false });
  const [favorites, setFavorites] = useState(() => new Set(initialFavorites));
  const [view, setView] = useState<View>("chart");
  const [toast, setToast] = useState<{ ok: boolean; text: string; at: number } | null>(null);
  const { state, error, lastOk, refresh } = useLive(initial, selected);
  const now = useNow(1_000, initial?.serverTime);

  const quotes = useMemo(() => new Map<string, LiveQuote>((state?.quotes ?? []).map((q) => [q.symbol, q])), [state]);
  const spec = specs.get(selected)!;
  const q = quotes.get(selected);
  const mids = useMemo(() => {
    const m: Record<string, number> = {};
    for (const [k, v] of quotes) if (v.bid > 0) m[k] = (v.bid + v.ask) / 2;
    return m;
  }, [quotes]);
  const rate = usdRate(spec.quoteCurrency, mids);
  const metrics = state?.metrics ?? null;
  const stale = lastOk > 0 && now - lastOk > 15_000;

  const blocked =
    state?.accountStatus === "DISABLED"
      ? "Trading is disabled on your simulated account. Contact support."
      : state?.accountStatus === "CLOSE_ONLY"
        ? "Your simulated account is in close-only mode."
        : state && !state.tradingEnabled
          ? "New trades are paused right now. You can still close positions."
          : null;

  const lines: ChartLine[] = useMemo(
    () =>
      (state?.positions ?? [])
        .filter((p) => p.symbol === selected)
        .flatMap((p) => [
          { price: p.openPrice, title: `${p.side} ${p.lots}`, kind: "entry" as const },
          ...(p.stopLoss ? [{ price: p.stopLoss, title: "SL", kind: "sl" as const }] : []),
          ...(p.takeProfit ? [{ price: p.takeProfit, title: "TP", kind: "tp" as const }] : []),
        ]),
    [state, selected],
  );

  function onResult(r: TradeResult) {
    setToast({ ok: r.ok, text: r.ok ? r.message : r.error, at: Date.now() });
    void refresh();
  }

  function select(symbol: string) {
    setSelected(symbol);
    setView("chart");
    router.replace(`/trading?symbol=${symbol}`, { scroll: false });
  }

  async function onFavorite(symbol: string) {
    const next = new Set(favorites);
    if (next.has(symbol)) next.delete(symbol);
    else next.add(symbol);
    setFavorites(next);
    const r = await toggleFavorite(symbol);
    setFavorites((cur) => {
      const s = new Set(cur);
      if (r.favorite) s.add(symbol);
      else s.delete(symbol);
      return s;
    });
  }

  const showToast = toast && now - toast.at < 8_000;

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Account bar */}
      <section
        aria-label="Simulated account"
        className="grid grid-cols-3 gap-2 sm:gap-3 lg:grid-cols-6"
        data-testid="account-bar"
      >
        {[
          ["Balance", fmtUsd(metrics?.balance), ""],
          ["Equity", fmtUsd(metrics?.equity), ""],
          ["Floating P&L", fmtUsd(metrics?.unrealized, { sign: true }), pnlClass(metrics?.unrealized)],
          ["Used margin", fmtUsd(metrics?.usedMargin), ""],
          ["Free margin", fmtUsd(metrics?.freeMargin), (metrics?.freeMargin ?? 0) < 0 ? "text-down" : ""],
          [
            "Margin level",
            metrics?.marginLevel === null || metrics?.marginLevel === undefined
              ? "—"
              : `${metrics.marginLevel.toFixed(1)}%`,
            "",
          ],
        ].map(([k, v, c]) => (
          <div key={k} className="glass min-w-0 rounded-2xl px-3 py-2.5 sm:px-4 sm:py-3">
            <p className="truncate text-xs text-muted">{k}</p>
            <p className={cn("tabular mt-0.5 truncate text-sm font-semibold sm:mt-1 sm:text-lg", c)}>{v}</p>
          </div>
        ))}
      </section>

      {(error || stale) && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-2xl border border-warn/30 bg-warn/10 px-4 py-3 text-sm text-warn"
        >
          <WifiOff className="h-4 w-4 shrink-0" />
          Connection problem — prices and figures may be out of date. Retrying…
        </p>
      )}
      {blocked && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-2xl border border-warn/30 bg-warn/10 px-4 py-3 text-sm text-warn"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {blocked}
        </p>
      )}
      {showToast && (
        <div
          role="status"
          aria-live="polite"
          data-testid="trade-toast"
          className={cn(
            "flex items-start gap-3 rounded-2xl border px-4 py-3 text-sm",
            toast.ok ? "border-up/30 bg-up/10 text-up" : "border-down/30 bg-down/10 text-down",
          )}
        >
          {toast.ok ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span className="min-w-0 flex-1">{toast.text}</span>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setToast(null)}
            className="shrink-0 opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Phone/tablet: one panel at a time, like the MetaTrader app. */}
      <div
        className="grid grid-cols-4 gap-1 rounded-full border border-line bg-surface p-1 text-sm font-semibold lg:hidden"
        role="tablist"
        aria-label="Terminal view"
      >
        {(["quotes", "chart", "trade", "positions"] as View[]).map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={view === v}
            onClick={() => setView(v)}
            className={cn(
              "rounded-full px-2 py-2 transition-colors",
              view === v ? "bg-surface-strong text-fg" : "text-muted",
            )}
          >
            {v === "quotes"
              ? "Quotes"
              : v === "chart"
                ? "Chart"
                : v === "trade"
                  ? "Trade"
                  : `Trades${state?.positions.length ? ` (${state.positions.length})` : ""}`}
          </button>
        ))}
      </div>

      <div className="grid gap-4 sm:gap-6 lg:grid-cols-[270px_minmax(0,1fr)_290px] xl:grid-cols-[300px_minmax(0,1fr)_320px]">
        <MarketWatch
          className={cn(
            "lg:h-[640px]",
            view !== "quotes" && "max-lg:hidden",
            view === "quotes" && "max-lg:max-h-[70dvh]",
          )}
          instruments={instruments}
          quotes={quotes}
          favorites={favorites}
          selected={selected}
          onSelect={select}
          onToggleFavorite={onFavorite}
        />

        <section
          className={cn(
            "glass flex min-w-0 flex-col rounded-[var(--radius-card)] lg:h-[640px]",
            view !== "chart" && "max-lg:hidden",
          )}
          aria-label={`${selected} chart`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line p-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold">{spec.symbol}</h2>
                <QuoteStatus q={q} now={now} />
              </div>
              <p className="truncate text-sm text-muted">
                {spec.name} · {CATEGORY_LABELS[spec.category]} · {q?.source === "BINANCE" ? "Binance" : "Twelve Data"}
              </p>
            </div>
            <div className="text-right">
              <p className="tabular text-sm">
                <span className="text-down">{fmtPrice(q?.bid, spec.digits)}</span>
                <span className="text-subtle"> / </span>
                <span className="text-up">{fmtPrice(q?.ask, spec.digits)}</span>
              </p>
              <p className={cn("tabular text-xs", pnlClass(q?.changePct))}>{fmtPct(q?.changePct)} today</p>
            </div>
          </div>
          {q && q.status !== "live" && q.reason && (
            <p className="border-b border-line bg-warn/5 px-4 py-2 text-xs text-warn">{q.reason}</p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
            <div className="flex flex-wrap gap-1" role="group" aria-label="Timeframe">
              {settings.timeframes.map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={tf === t}
                  onClick={() => setTf(t as CandleTimeframe)}
                  className={cn(
                    "rounded-lg px-2.5 py-1.5 text-xs font-semibold",
                    tf === t ? "bg-surface-strong text-fg" : "text-muted hover:text-fg",
                  )}
                >
                  {TF_LABEL[t] ?? t}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Indicators">
              {(
                [
                  ["ma20", "MA 20"],
                  ["ma50", "MA 50"],
                  ["rsi", "RSI"],
                  ["macd", "MACD"],
                ] as [keyof Indicators, string][]
              ).map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={ind[k]}
                  onClick={() => setInd((cur) => ({ ...cur, [k]: !cur[k] }))}
                  className={cn(
                    "rounded-lg border px-2.5 py-1.5 text-xs font-semibold",
                    ind[k] ? "border-accent/50 bg-accent-violet/15 text-fg" : "border-line text-muted hover:text-fg",
                  )}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
          <TerminalChart
            className="h-[360px] flex-1 sm:h-[420px] lg:h-auto"
            symbol={selected}
            digits={spec.digits}
            tf={tf}
            indicators={ind}
            mid={q && q.bid > 0 ? (q.bid + q.ask) / 2 : null}
            bid={q && q.bid > 0 ? q.bid : null}
            ask={q && q.ask > 0 ? q.ask : null}
            lines={lines}
          />
          <p className="px-4 pb-3 text-xs text-subtle">
            Candles show the provider&apos;s prices; bid/ask lines include the platform spread. Scroll or pinch to zoom,
            drag to move.
          </p>
        </section>

        <OrderPanel
          className={cn(view !== "trade" && "max-lg:hidden")}
          spec={spec}
          quote={q}
          rate={rate}
          metrics={metrics}
          settings={settings}
          blocked={blocked}
          onResult={onResult}
        />
      </div>

      <div className={cn(view !== "positions" && "max-lg:hidden")}>
        <PositionsPanel
          state={state}
          specs={specs}
          quotes={quotes}
          settings={settings}
          selected={selected}
          now={now}
          initialTab={(params.get("tab") as "positions" | "orders" | "closed" | null) ?? undefined}
          onResult={onResult}
        />
      </div>
    </div>
  );
}
