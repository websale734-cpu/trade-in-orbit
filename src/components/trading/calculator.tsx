"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import {
  lotsError,
  marginUsd,
  notionalUsd,
  pointValueUsd,
  profitUsd,
  usdRate,
  type InstrumentSpec,
  type Side,
} from "@/lib/sim/calc";
import { fmtPrice, fmtUsd, optNum, pnlClass } from "./format";
import type { LiveQuote } from "@/server/sim/live";

const input =
  "tabular h-10 w-full min-w-0 rounded-xl border border-line-strong bg-surface px-3 text-sm outline-none focus:border-accent";

function Out({ k, v, className }: { k: string; v: React.ReactNode; className?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <dt className="text-muted">{k}</dt>
      <dd className={cn("tabular text-right font-medium", className)}>{v}</dd>
    </div>
  );
}

/** Trade calculator: margin, point value and the result at stop loss / take profit, same formulas as the engine. */
export function Calculator({
  specs,
  quotes,
  selected,
}: {
  specs: Map<string, InstrumentSpec>;
  quotes: Map<string, LiveQuote>;
  selected: string;
}) {
  const [symbol, setSymbol] = useState(selected);
  const [side, setSide] = useState<Side>("BUY");
  const [lots, setLots] = useState("");
  const [entry, setEntry] = useState("");
  const [sl, setSl] = useState("");
  const [tp, setTp] = useState("");
  const spec = specs.get(symbol);
  if (!spec) return null;
  const q = quotes.get(symbol);
  const mids: Record<string, number> = {};
  for (const [k, v] of quotes) if (v.bid > 0) mids[k] = (v.bid + v.ask) / 2;
  const rate = usdRate(spec.quoteCurrency, mids);
  const l = Number(lots || spec.minLots);
  const marketEntry = q && q.bid > 0 ? (side === "BUY" ? q.ask : q.bid) : null;
  const e = optNum(entry) ?? marketEntry;
  const s = optNum(sl);
  const t = optNum(tp);
  const lErr = lotsError(l, spec);
  const ok = !lErr && rate !== null && e !== null && e > 0;
  const notional = ok ? notionalUsd(l, spec.contractSize, e!, rate!) : null;
  const atSl = ok && s ? profitUsd(side, l, spec.contractSize, e!, s, rate!) : null;
  const atTp = ok && t ? profitUsd(side, l, spec.contractSize, e!, t, rate!) : null;
  const commission = !lErr ? l * spec.commissionPerLot : null;

  return (
    <div className="grid gap-4 lg:grid-cols-2" data-testid="calculator">
      <div className="grid grid-cols-2 gap-3">
        <label className="col-span-2 block sm:col-span-1">
          <span className="mb-1.5 block text-xs text-muted">Instrument</span>
          <select className={input} value={symbol} onChange={(ev) => setSymbol(ev.target.value)}>
            {[...specs.values()].map((x) => (
              <option key={x.symbol} value={x.symbol}>
                {x.symbol} · {x.name}
              </option>
            ))}
          </select>
        </label>
        <label className="col-span-2 block sm:col-span-1">
          <span className="mb-1.5 block text-xs text-muted">Direction</span>
          <select className={input} value={side} onChange={(ev) => setSide(ev.target.value as Side)}>
            <option value="BUY">Buy</option>
            <option value="SELL">Sell</option>
          </select>
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">Volume (lots)</span>
          <input
            className={input}
            inputMode="decimal"
            placeholder={String(spec.minLots)}
            value={lots}
            onChange={(ev) => setLots(ev.target.value)}
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">Entry price</span>
          <input
            className={input}
            inputMode="decimal"
            placeholder={marketEntry ? fmtPrice(marketEntry, spec.digits) : ""}
            value={entry}
            onChange={(ev) => setEntry(ev.target.value)}
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">Stop loss</span>
          <input className={input} inputMode="decimal" value={sl} onChange={(ev) => setSl(ev.target.value)} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">Take profit</span>
          <input className={input} inputMode="decimal" value={tp} onChange={(ev) => setTp(ev.target.value)} />
        </label>
      </div>
      <dl className="rounded-2xl border border-line bg-surface px-4 py-2 text-sm">
        {lErr && <p className="py-1.5 text-down">{lErr}</p>}
        {rate === null && (
          <p className="py-1.5 text-warn">
            A conversion price for {spec.quoteCurrency} isn&apos;t available right now.
          </p>
        )}
        <Out k="Trade amount (notional)" v={fmtUsd(notional)} />
        <Out
          k={`Margin (1:${spec.leverage})`}
          v={fmtUsd(notional === null ? null : marginUsd(notional, spec.leverage))}
        />
        <Out k="Commission" v={fmtUsd(commission)} />
        <Out k="Value of 1 point" v={ok ? `$${pointValueUsd(l, spec, rate!).toFixed(4)}` : "—"} />
        <Out k="Result at stop loss" v={fmtUsd(atSl, { sign: true })} className={pnlClass(atSl)} />
        <Out k="Result at take profit" v={fmtUsd(atTp, { sign: true })} className={pnlClass(atTp)} />
        <Out k="Risk / reward" v={atSl && atTp && atSl < 0 ? `1 : ${(atTp / -atSl).toFixed(2)}` : "—"} />
        <p className="py-2 text-xs text-subtle">
          Figures in simulated USD, before spread changes. Same formulas the engine uses to settle trades.
        </p>
      </dl>
    </div>
  );
}
