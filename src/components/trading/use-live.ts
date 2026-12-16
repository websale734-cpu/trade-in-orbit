"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { LiveState } from "@/server/sim/live";

const POLL_MS = 2_500;

/**
 * Polls /api/trading/live while the page is visible. Prices and account
 * figures always come from the server (the terminal never invents a price).
 */
export function useLive(initial: LiveState | null, focus: string) {
  const [state, setState] = useState<LiveState | null>(initial);
  const [error, setError] = useState<string | null>(null);
  const [lastOk, setLastOk] = useState<number>(() => (initial ? initial.serverTime : 0));
  const router = useRouter();
  const focusRef = useRef(focus);
  const inflight = useRef(false);

  useEffect(() => {
    focusRef.current = focus;
  }, [focus]);

  const refresh = useCallback(async () => {
    if (inflight.current) return;
    inflight.current = true;
    try {
      const res = await fetch(`/api/trading/live?focus=${encodeURIComponent(focusRef.current)}`, { cache: "no-store" });
      if (res.status === 401) {
        router.push(`/login?next=${encodeURIComponent(window.location.pathname)}`);
        return;
      }
      if (!res.ok)
        throw new Error(
          ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${res.status}`,
        );
      setState((await res.json()) as LiveState);
      setLastOk(Date.now());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection problem");
    } finally {
      inflight.current = false;
    }
  }, [router]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const loop = async () => {
      if (stopped) return;
      if (document.visibilityState === "visible") await refresh();
      timer = setTimeout(loop, POLL_MS);
    };
    timer = setTimeout(loop, 0);
    const onVis = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [refresh]);

  // Refresh promptly when the focused symbol changes.
  useEffect(() => {
    const t = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(t);
  }, [focus, refresh]);

  return { state, error, lastOk, refresh };
}

/** A ticking "now" for countdowns and quote ages. */
export function useNow(intervalMs = 1_000, start?: number) {
  // Start from the server's timestamp when given, so the server render and hydration
  // show the same countdowns (no hydration mismatch); the browser clock takes over at the first tick.
  const [now, setNow] = useState(() => start ?? Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
