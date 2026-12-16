"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DemoMetrics } from "@/server/sim/manager";
import type { PositionView } from "@/server/sim/account";
import type { totals } from "@/server/sim/reports";

export type TradingTotals = Awaited<ReturnType<typeof totals>>;

export type AdminLive = {
  metrics: Record<string, DemoMetrics>;
  positions: Record<string, PositionView[]>;
  /** Trading totals (volume, realised P/L, trade corrections); single-customer requests only. */
  totals?: Record<string, TradingTotals>;
  at: number;
};

const POLL_MS = 3_000;

/**
 * Polls /api/admin/trading-accounts while the tab is visible, so the figures on
 * Admin -> Trading accounts move with the market (the same numbers the
 * customer's terminal shows). `refresh()` fetches immediately, e.g. after an edit.
 */
export function useAdminMetrics(initial: AdminLive, query: { users?: string[]; user?: string }) {
  const [data, setData] = useState<AdminLive>(initial);
  const [error, setError] = useState<string | null>(null);
  const inflight = useRef(false);
  const qs = query.user ? `user=${encodeURIComponent(query.user)}` : `users=${(query.users ?? []).join(",")}`;
  const empty = !query.user && (query.users ?? []).length === 0;

  const refresh = useCallback(async () => {
    if (inflight.current || empty) return;
    inflight.current = true;
    try {
      const res = await fetch(`/api/admin/trading-accounts?${qs}`, { cache: "no-store" });
      if (!res.ok)
        throw new Error(
          ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${res.status}`,
        );
      setData((await res.json()) as AdminLive);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Figures unavailable right now.");
    } finally {
      inflight.current = false;
    }
  }, [qs, empty]);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [refresh]);

  return { data, error, refresh };
}

export const usd = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const tone = (n: number) => (n > 0 ? "text-up" : n < 0 ? "text-down" : "");
export const levelText = (x: number | null) =>
  x === null ? "—" : `${x.toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
