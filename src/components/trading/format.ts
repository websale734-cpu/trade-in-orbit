/** Display helpers for the simulated trading terminal (client-safe). */

export const fmtPrice = (n: number | null | undefined, digits: number) =>
  n === null || n === undefined || !Number.isFinite(n) || n <= 0 ? "—" : n.toFixed(digits);

/** Simulated USD, e.g. "$1,234.56" / "-$12.00". */
export function fmtUsd(n: number | null | undefined, opts: { sign?: boolean } = {}) {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (n < 0) return `-$${abs}`;
  return `${opts.sign && n > 0 ? "+" : ""}$${abs}`;
}

export const fmtPct = (n: number | null | undefined, digits = 2) =>
  n === null || n === undefined || !Number.isFinite(n) ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(digits)}%`;

export const fmtLots = (n: number) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(8))));

export const pnlClass = (n: number | null | undefined) =>
  n === null || n === undefined || n === 0 ? "text-muted" : n > 0 ? "text-up" : "text-down";

/** Local date-time, e.g. "15 Dec, 14:05:09". */
export function fmtTime(iso: string | number | null | undefined, withSeconds = true) {
  if (iso === null || iso === undefined) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
    hour12: false,
  });
}

/** "4s ago", "3m ago", "2h ago". */
export function ageLabel(ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3_600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3_600)}h ago`;
  return `${Math.floor(s / 86_400)}d ago`;
}

export const ORDER_TYPE_LABEL: Record<string, string> = {
  BUY_LIMIT: "Buy limit",
  SELL_LIMIT: "Sell limit",
  BUY_STOP: "Buy stop",
  SELL_STOP: "Sell stop",
};

export const REASON_LABEL: Record<string, string> = {
  MANUAL: "Closed manually",
  STOP_LOSS: "Stop loss",
  TAKE_PROFIT: "Take profit",
  TRAILING_STOP: "Trailing stop",
  EXPIRY: "Expired",
  STOP_OUT: "Stop out",
  ADMIN: "Closed by Trade In Orbit",
};

export const STATUS_LABEL: Record<string, string> = {
  live: "Live",
  delayed: "Delayed",
  closed: "Market closed",
  unavailable: "No data",
};

export function newKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** Parse an optional numeric input ("" -> null). */
export function optNum(v: string): number | null {
  const t = v.trim().replace(/,/g, "");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}
