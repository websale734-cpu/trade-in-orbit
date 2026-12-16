"use client";

import { useEffect, useRef, useState } from "react";
import type { IChartApi, IPriceLine, ISeriesApi, UTCTimestamp } from "lightweight-charts";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { macd, rsi, sma } from "./indicators";
import { fmtPrice } from "./format";
import type { CandleTimeframe } from "@/server/market-data/types";

type Bar = [number, number, number, number, number];
type Lib = typeof import("lightweight-charts");

export type Indicators = { ma20: boolean; ma50: boolean; rsi: boolean; macd: boolean };
export type ChartLine = { price: number; title: string; kind: "entry" | "sl" | "tp" };

const TF_SECONDS: Record<CandleTimeframe, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "30m": 1800,
  "1h": 3600,
  "4h": 14_400,
  "1d": 86_400,
};
/** Re-sync history with the provider this often. */
const RESYNC_MS = 60_000;

/** Bar times are drawn in the viewer's time zone. */
const toTime = (sec: number) => (sec - new Date(sec * 1000).getTimezoneOffset() * 60) as UTCTimestamp;

/**
 * Candlestick chart with indicators (TradingView Lightweight Charts, panes for
 * RSI and MACD). History comes from the instrument's market-data provider via
 * /api/trading/candles; the forming candle follows the live quote the terminal
 * already polls, so the chart and the order panel always show the same price.
 * Mouse wheel / pinch zooms, drag pans.
 */
export function TerminalChart({
  symbol,
  digits,
  tf,
  indicators,
  mid,
  bid,
  ask,
  lines,
  className,
}: {
  symbol: string;
  digits: number;
  tf: CandleTimeframe;
  indicators: Indicators;
  /** Latest provider mid price (null when unavailable). */
  mid: number | null;
  bid: number | null;
  ask: number | null;
  lines: ChartLine[];
  className?: string;
}) {
  const elRef = useRef<HTMLDivElement>(null);
  const barsRef = useRef<Bar[]>([]);
  const chartRef = useRef<{
    lib: Lib;
    chart: IChartApi;
    candles: ISeriesApi<"Candlestick">;
    ma20?: ISeriesApi<"Line">;
    ma50?: ISeriesApi<"Line">;
    rsi?: ISeriesApi<"Line">;
    macd?: { line: ISeriesApi<"Line">; signal: ISeriesApi<"Line">; hist: ISeriesApi<"Histogram"> };
    priceLines: IPriceLine[];
    colors: Record<string, string>;
  } | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "empty">("loading");
  const [note, setNote] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);
  const indKey = `${indicators.ma20}${indicators.ma50}${indicators.rsi}${indicators.macd}`;

  // (Re)build the chart for this symbol, timeframe and indicator set.
  useEffect(() => {
    let disposed = false;
    let resync: ReturnType<typeof setInterval> | undefined;
    let observer: MutationObserver | undefined;
    const ind = indicators;
    barsRef.current = [];

    (async () => {
      const lib = await import("lightweight-charts");
      const el = elRef.current;
      if (disposed || !el) return;
      const colors = readColors();
      const chart = lib.createChart(el, {
        autoSize: true,
        crosshair: { mode: lib.CrosshairMode.Normal },
        handleScroll: { vertTouchDrag: false },
        timeScale: { rightOffset: 4, secondsVisible: false, timeVisible: tf !== "1d", borderColor: colors.line },
        rightPriceScale: { borderColor: colors.line },
        layout: {
          background: { type: lib.ColorType.Solid, color: "rgba(0,0,0,0)" },
          textColor: colors.subtle,
          fontSize: 12,
          fontFamily: getComputedStyle(document.body).fontFamily,
          panes: { separatorColor: colors.line, enableResize: true },
        },
        grid: { vertLines: { color: colors.grid }, horzLines: { color: colors.grid } },
        localization: { priceFormatter: (p: number) => p.toFixed(digits) },
      });
      const candles = chart.addSeries(lib.CandlestickSeries, {
        upColor: colors.up,
        downColor: colors.down,
        wickUpColor: colors.up,
        wickDownColor: colors.down,
        borderVisible: false,
        priceFormat: { type: "price", precision: digits, minMove: 10 ** -digits },
        priceLineVisible: false,
      });
      const c: NonNullable<typeof chartRef.current> = { lib, chart, candles, priceLines: [], colors };
      const lineOpts = (color: string) => ({
        color,
        lineWidth: 1 as const,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      if (ind.ma20) c.ma20 = chart.addSeries(lib.LineSeries, { ...lineOpts(colors.cyan), title: "MA 20" });
      if (ind.ma50) c.ma50 = chart.addSeries(lib.LineSeries, { ...lineOpts(colors.violet), title: "MA 50" });
      let pane = 1;
      if (ind.rsi) {
        c.rsi = chart.addSeries(
          lib.LineSeries,
          {
            ...lineOpts(colors.violet),
            title: "RSI 14",
            lastValueVisible: true,
            priceFormat: { type: "price", precision: 1, minMove: 0.1 },
          },
          pane,
        );
        c.rsi.createPriceLine({
          price: 70,
          color: colors.muted,
          lineStyle: lib.LineStyle.Dashed,
          lineWidth: 1,
          axisLabelVisible: false,
        });
        c.rsi.createPriceLine({
          price: 30,
          color: colors.muted,
          lineStyle: lib.LineStyle.Dashed,
          lineWidth: 1,
          axisLabelVisible: false,
        });
        pane++;
      }
      if (ind.macd) {
        const fmt = { type: "price" as const, precision: digits + 1, minMove: 10 ** -(digits + 1) };
        c.macd = {
          hist: chart.addSeries(
            lib.HistogramSeries,
            { priceLineVisible: false, lastValueVisible: false, priceFormat: fmt, title: "MACD 12,26,9" },
            pane,
          ),
          line: chart.addSeries(lib.LineSeries, { ...lineOpts(colors.cyan), priceFormat: fmt }, pane),
          signal: chart.addSeries(lib.LineSeries, { ...lineOpts(colors.warn), priceFormat: fmt }, pane),
        };
      }
      const panes = chart.panes();
      for (let i = 1; i < panes.length; i++) panes[i].setHeight(90);
      chartRef.current = c;
      observer = new MutationObserver(() => setEpoch((e) => e + 1));
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

      const load = async (first: boolean) => {
        try {
          const res = await fetch(`/api/trading/candles?symbol=${symbol}&tf=${tf}`, { cache: "no-store" });
          const body = (await res.json()) as { bars?: Bar[]; error?: string | null };
          if (disposed) return;
          const bars = body.bars ?? [];
          setNote(body.error ? `Chart data: ${body.error}` : null);
          if (!bars.length) {
            if (first) setStatus("empty");
            return;
          }
          // Keep a forming candle that live quotes already moved past this snapshot.
          const prev = barsRef.current.at(-1);
          const merged = bars.slice();
          if (prev && prev[0] > merged[merged.length - 1][0]) merged.push(prev);
          barsRef.current = merged;
          draw(c, merged);
          if (first) {
            chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, merged.length - 120), to: merged.length + 4 });
            setStatus("ready");
          }
        } catch {
          if (first && !disposed) setStatus("empty");
        }
      };
      await load(true);
      resync = setInterval(() => void load(false), RESYNC_MS);
    })();

    return () => {
      disposed = true;
      clearInterval(resync);
      observer?.disconnect();
      chartRef.current?.chart.remove();
      chartRef.current = null;
    };
    // indicators are captured through indKey; rebuilding on each object identity would flicker.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, tf, indKey, digits, epoch]);

  // Move the forming candle with every live quote.
  useEffect(() => {
    const c = chartRef.current;
    if (!c || mid === null || !(mid > 0) || status !== "ready") return;
    const bars = barsRef.current;
    const step = TF_SECONDS[tf];
    const t = Math.floor(Date.now() / 1000 / step) * step;
    const last = bars.at(-1);
    if (!last) return;
    if (t > last[0]) bars.push([t, mid, mid, mid, mid]);
    else if (t === last[0])
      bars[bars.length - 1] = [last[0], last[1], Math.max(last[2], mid), Math.min(last[3], mid), mid];
    else return;
    const b = bars[bars.length - 1];
    c.candles.update({ time: toTime(b[0]), open: b[1], high: b[2], low: b[3], close: b[4] });
    drawIndicators(c, bars, true);
  }, [mid, tf, status]);

  // Bid / ask and position lines.
  useEffect(() => {
    const c = chartRef.current;
    if (!c || status !== "ready") return;
    for (const l of c.priceLines) c.candles.removePriceLine(l);
    c.priceLines = [];
    const { LineStyle } = c.lib;
    if (bid && bid > 0)
      c.priceLines.push(
        c.candles.createPriceLine({
          price: bid,
          color: c.colors.down,
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          title: "Bid",
        }),
      );
    if (ask && ask > 0)
      c.priceLines.push(
        c.candles.createPriceLine({
          price: ask,
          color: c.colors.up,
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          title: "Ask",
        }),
      );
    for (const l of lines)
      c.priceLines.push(
        c.candles.createPriceLine({
          price: l.price,
          color: l.kind === "entry" ? c.colors.violet : l.kind === "sl" ? c.colors.down : c.colors.up,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          title: l.title,
        }),
      );
  }, [bid, ask, lines, status]);

  return (
    <div className={cn("relative min-h-[300px]", className)}>
      <div ref={elRef} className="absolute inset-0" aria-label={`${symbol} price chart`} role="img" />
      {status !== "ready" && (
        <div className="absolute inset-0 grid place-items-center text-sm text-muted">
          {status === "loading" ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            <p className="max-w-xs px-4 text-center">
              {note ?? "No chart data is available for this instrument right now."}
            </p>
          )}
        </div>
      )}
      {status === "ready" && note && (
        <p className="absolute top-2 left-2 rounded-md bg-bg/80 px-2 py-1 text-xs text-warn">{note}</p>
      )}
      <span className="sr-only">Latest price {fmtPrice(mid, digits)}</span>
    </div>
  );
}

function draw(c: ChartHandle, bars: Bar[]) {
  c.candles.setData(bars.map(([t, o, h, l, cl]) => ({ time: toTime(t), open: o, high: h, low: l, close: cl })));
  drawIndicators(c, bars, false);
}

type ChartHandle = {
  candles: ISeriesApi<"Candlestick">;
  ma20?: ISeriesApi<"Line">;
  ma50?: ISeriesApi<"Line">;
  rsi?: ISeriesApi<"Line">;
  macd?: { line: ISeriesApi<"Line">; signal: ISeriesApi<"Line">; hist: ISeriesApi<"Histogram"> };
  colors: Record<string, string>;
};

function drawIndicators(c: ChartHandle, bars: Bar[], lastOnly: boolean) {
  const closes = bars.map((b) => b[4]);
  const times = bars.map((b) => toTime(b[0]));
  const put = (s: ISeriesApi<"Line"> | undefined, values: (number | null)[]) => {
    if (!s) return;
    if (lastOnly) {
      const v = values.at(-1);
      if (v !== null && v !== undefined) s.update({ time: times[times.length - 1], value: v });
      return;
    }
    s.setData(values.flatMap((v, i) => (v === null ? [] : [{ time: times[i], value: v }])));
  };
  put(c.ma20, sma(closes, 20));
  put(c.ma50, sma(closes, 50));
  if (c.rsi) put(c.rsi, rsi(closes, 14));
  if (c.macd) {
    const m = macd(closes);
    put(c.macd.line, m.line);
    put(c.macd.signal, m.signal);
    const histData = m.hist.flatMap((v, i) =>
      v === null ? [] : [{ time: times[i], value: v, color: v >= 0 ? c.colors.upSoft : c.colors.downSoft }],
    );
    if (lastOnly) {
      const h = histData.at(-1);
      if (h && h.time === times[times.length - 1]) c.macd.hist.update(h);
    } else c.macd.hist.setData(histData);
  }
}

/** Theme tokens resolved to rgba() strings the canvas understands. */
function readColors(): Record<string, string> {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const styles = getComputedStyle(document.documentElement);
  const color = (name: string, alpha = 1) => {
    const value = styles.getPropertyValue(name).trim();
    if (!ctx || !value) return value || "transparent";
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "#000";
    ctx.fillStyle = value;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return `rgba(${r},${g},${b},${((a / 255) * alpha).toFixed(3)})`;
  };
  return {
    up: color("--up"),
    down: color("--down"),
    upSoft: color("--up", 0.5),
    downSoft: color("--down", 0.5),
    grid: color("--chart-grid"),
    line: color("--line-strong"),
    muted: color("--muted"),
    subtle: color("--subtle"),
    violet: color("--accent-violet"),
    cyan: color("--accent-cyan"),
    warn: color("--warn"),
  };
}
