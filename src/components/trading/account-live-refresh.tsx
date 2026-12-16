"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

const CHECK_MS = 3_000;
/** With open positions, figures move with prices: re-render at least this often. */
const PRICE_MS = 10_000;

/**
 * Keeps the Account & Statements page current without a manual refresh: checks
 * a cheap fingerprint of the account every few seconds (while the tab is
 * visible) and re-renders the page when it changes, e.g. after a trade, or a
 * credit or correction recorded by Trade In Orbit.
 */
export function AccountLiveRefresh({ version, open }: { version: string; open: number }) {
  const router = useRouter();
  const last = useRef({ v: version, open, renderedAt: 0 });
  const [updated, setUpdated] = useState<number | null>(null);

  useEffect(() => {
    last.current = { v: version, open, renderedAt: Date.now() };
  }, [version, open]);

  useEffect(() => {
    let busy = false;
    const t = setInterval(async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const res = await fetch("/api/trading/account-version", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { v: string; open: number };
        const stale = data.open > 0 && Date.now() - last.current.renderedAt > PRICE_MS;
        if (data.v !== last.current.v || stale) {
          last.current = { v: data.v, open: data.open, renderedAt: Date.now() };
          router.refresh();
          setUpdated(Date.now());
        }
      } catch {
        // Offline for a moment: try again on the next tick.
      } finally {
        busy = false;
      }
    }, CHECK_MS);
    return () => clearInterval(t);
  }, [router]);

  return (
    <p className="flex items-center gap-2 text-xs text-subtle" aria-live="polite" data-testid="account-live">
      <span className="inline-block h-2 w-2 rounded-full bg-up" aria-hidden />
      Live account figures
      {updated !== null && <span suppressHydrationWarning>· updated {new Date(updated).toLocaleTimeString()}</span>}
    </p>
  );
}
