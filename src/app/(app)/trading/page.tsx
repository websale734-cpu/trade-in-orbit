import type { Metadata } from "next";
import { Suspense } from "react";
import { requireUser } from "@/server/auth/dal";
import { db } from "@/server/db";
import { allInstruments, specOf, tradingSettings } from "@/server/sim/core";
import { liveState } from "@/server/sim/live";
import { Terminal } from "@/components/trading/terminal";

export const metadata: Metadata = { title: "Trading terminal" };

export default async function TradingPage({ searchParams }: PageProps<"/trading">) {
  const { user } = await requireUser("/trading");
  const sp = await searchParams;
  const focus = typeof sp.symbol === "string" && /^[A-Z0-9]{2,12}$/.test(sp.symbol) ? sp.symbol : "EURUSD";
  const [instruments, settings, favorites, initial] = await Promise.all([
    allInstruments(),
    tradingSettings(),
    db.instrumentFavorite.findMany({ where: { userId: user.id }, select: { symbol: true } }),
    liveState(user.id, focus),
  ]);
  const visible = instruments.filter((i) => i.enabled).map(specOf);
  if (visible.length === 0)
    return (
      <p className="glass rounded-[var(--radius-card)] p-6 text-sm text-muted">
        No instruments are available right now.
      </p>
    );
  return (
    <Suspense>
      <Terminal
        instruments={visible}
        initial={initial}
        initialFavorites={favorites.map((f) => f.symbol)}
        settings={{
          durations: settings.durations,
          allowNoExpiry: settings.allowNoExpiry,
          pendingOrders: settings.pendingOrders,
          trailingStops: settings.trailingStops,
          partialClose: settings.partialClose,
          timeframes: settings.timeframes,
        }}
      />
    </Suspense>
  );
}
