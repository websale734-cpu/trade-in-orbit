"use client";

import { useMemo, useState } from "react";
import { Search, Star } from "lucide-react";
import { cn } from "@/lib/utils";
import { CATEGORY_LABELS, type InstrumentSpec } from "@/lib/sim/calc";
import { ageLabel, fmtPct, fmtPrice, STATUS_LABEL } from "./format";
import type { LiveQuote } from "@/server/sim/live";

type Filter = "all" | "favorites" | InstrumentSpec["category"];

/** Quote status pill: Live is green; anything else says exactly why it isn't. */
export function QuoteStatus({ q, now, className }: { q: LiveQuote | undefined; now: number; className?: string }) {
  const status = q?.status ?? "unavailable";
  const age = q && q.fetchedAt ? now - Math.max(q.fetchedAt, q.providerTime || 0) : NaN;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        status === "live"
          ? "bg-up/10 text-up"
          : status === "unavailable"
            ? "bg-down/10 text-down"
            : "bg-warn/10 text-warn",
        className,
      )}
      title={q?.reason ?? undefined}
    >
      <span
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          status === "live" ? "bg-up" : status === "unavailable" ? "bg-down" : "bg-warn",
        )}
      />
      {STATUS_LABEL[status]}
      {status !== "live" && status !== "unavailable" && Number.isFinite(age) && (
        <span className="opacity-80">· {ageLabel(age)}</span>
      )}
    </span>
  );
}

export function MarketWatch({
  instruments,
  quotes,
  favorites,
  selected,
  onSelect,
  onToggleFavorite,
  className,
}: {
  instruments: InstrumentSpec[];
  quotes: Map<string, LiveQuote>;
  favorites: Set<string>;
  selected: string;
  onSelect: (symbol: string) => void;
  onToggleFavorite: (symbol: string) => void;
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const categories = useMemo(() => [...new Set(instruments.map((i) => i.category))], [instruments]);
  const shown = instruments.filter((i) => {
    if (filter === "favorites" && !favorites.has(i.symbol)) return false;
    if (filter !== "all" && filter !== "favorites" && i.category !== filter) return false;
    const q = query.trim().toLowerCase();
    return !q || i.symbol.toLowerCase().includes(q) || i.name.toLowerCase().includes(q);
  });

  return (
    <section
      className={cn("glass flex min-w-0 flex-col rounded-[var(--radius-card)]", className)}
      aria-label="Market watch"
    >
      <div className="space-y-3 border-b border-line p-4">
        <h2 className="font-semibold">Market watch</h2>
        <label className="relative block">
          <span className="sr-only">Search instruments</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-subtle" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search EURUSD, gold, Apple…"
            className="h-10 w-full rounded-xl border border-line-strong bg-surface pr-3 pl-9 text-sm outline-none focus:border-accent"
          />
        </label>
        <div className="-mx-1 flex flex-wrap gap-1.5" role="tablist" aria-label="Instrument groups">
          {(["all", "favorites", ...categories] as Filter[]).map((f) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={filter === f}
              onClick={() => setFilter(f)}
              className={cn(
                "rounded-full px-3 py-1.5 text-xs font-semibold transition-colors",
                filter === f ? "bg-surface-strong text-fg" : "text-muted hover:text-fg",
              )}
            >
              {f === "all" ? "All" : f === "favorites" ? "★ Favourites" : CATEGORY_LABELS[f]}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-[1.5rem_minmax(0,1fr)_4.25rem_4.25rem] gap-x-2 px-3.5 pt-3 pb-1 text-xs text-subtle">
        <span />
        <span>Symbol</span>
        <span className="text-right">Bid</span>
        <span className="text-right">Ask</span>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" data-testid="market-watch">
        {shown.length === 0 && (
          <li className="px-3 py-8 text-center text-sm text-muted">
            {filter === "favorites"
              ? "Tap the star next to an instrument to add it here."
              : "No instruments match your search."}
          </li>
        )}
        {shown.map((i) => {
          const q = quotes.get(i.symbol);
          const has = q && q.bid > 0;
          const spread = has ? Math.round((q.ask - q.bid) * 10 ** i.digits) : null;
          return (
            <li key={i.symbol}>
              <div
                className={cn(
                  "grid grid-cols-[1.5rem_minmax(0,1fr)_4.25rem_4.25rem] items-center gap-x-2 rounded-xl px-1.5 py-2 transition-colors",
                  selected === i.symbol ? "bg-surface-strong" : "hover:bg-surface",
                )}
              >
                <button
                  type="button"
                  onClick={() => onToggleFavorite(i.symbol)}
                  aria-label={
                    favorites.has(i.symbol) ? `Remove ${i.symbol} from favourites` : `Add ${i.symbol} to favourites`
                  }
                  aria-pressed={favorites.has(i.symbol)}
                  className="row-span-2 grid h-8 w-6 place-items-center text-subtle hover:text-warn"
                >
                  <Star className={cn("h-3.5 w-3.5", favorites.has(i.symbol) && "fill-warn text-warn")} />
                </button>
                <button
                  type="button"
                  onClick={() => onSelect(i.symbol)}
                  className="col-span-3 grid grid-cols-subgrid items-baseline text-left"
                  aria-current={selected === i.symbol ? "true" : undefined}
                  aria-label={`${i.symbol} ${i.name}`}
                >
                  <span className="truncate text-sm font-semibold">{i.symbol}</span>
                  <span className="tabular text-right text-sm text-down">{has ? fmtPrice(q.bid, i.digits) : "—"}</span>
                  <span className="tabular text-right text-sm text-up">{has ? fmtPrice(q.ask, i.digits) : "—"}</span>
                  <span className="col-span-3 mt-0.5 flex min-w-0 items-center gap-1.5 text-xs">
                    <span
                      className={cn(
                        "tabular",
                        (q?.changePct ?? 0) > 0 ? "text-up" : (q?.changePct ?? 0) < 0 ? "text-down" : "text-subtle",
                      )}
                    >
                      {fmtPct(q?.changePct)}
                    </span>
                    {q && q.status !== "live" && (
                      <span className={cn("truncate", q.status === "unavailable" ? "text-down" : "text-warn")}>
                        · {STATUS_LABEL[q.status]}
                      </span>
                    )}
                    {spread !== null && q?.status === "live" && <span className="text-subtle">· spread {spread}</span>}
                    <span className="ml-auto truncate text-subtle">{i.name}</span>
                  </span>
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="border-t border-line px-4 py-3 text-xs leading-relaxed text-subtle">
        {instruments.every((i) => i.category === "CRYPTO")
          ? "Prices from Binance (real-time)."
          : "Prices: crypto from Binance (real-time), others from Twelve Data."}{" "}
        Bid/ask include the platform spread.
      </p>
    </section>
  );
}
