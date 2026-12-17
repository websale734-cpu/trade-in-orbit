"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight, Trophy, UserPlus } from "lucide-react";
import { TierBadge } from "./tier-badge";
import { cn } from "@/lib/utils";

export type BannerLeader = { rank: number; name: string; level: number; tierName: string; count: number };

const MEDAL = ["text-amber-400", "text-slate-300", "text-[#c67a45]"];

/**
 * Dashboard banner cycling through this month's top 10 referrers. Empty places
 * invite the customer instead of showing made-up names. Pauses on hover and
 * stays still for people who prefer reduced motion.
 */
export function LeaderboardBanner({
  month,
  leaders,
  prize,
}: {
  month: string;
  leaders: BannerLeader[];
  prize: string | null;
}) {
  const slots = Array.from({ length: 10 }, (_, i) => leaders.find((l) => l.rank === i + 1) ?? null);
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => setI((v) => (v + 1) % 10), 2600);
    return () => clearInterval(id);
  }, [paused]);

  const slot = slots[i];
  return (
    <Link
      href="/rewards/leaderboard"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="group relative block overflow-hidden rounded-[var(--radius-card)] border border-accent-violet/30 bg-gradient-to-r from-violet-600/15 via-sky-500/10 to-violet-600/15 p-4 sm:p-5"
      data-testid="leaderboard-banner"
      aria-label={`${month} referral leaderboard. Open the full leaderboard.`}
    >
      <span
        aria-hidden
        className="animate-shimmer pointer-events-none absolute inset-0 bg-[linear-gradient(110deg,transparent_30%,rgba(255,255,255,0.12)_50%,transparent_70%)] bg-[length:200%_100%]"
      />
      <div className="relative flex items-center gap-3 sm:gap-5">
        <span className="bg-brand grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-white shadow-[0_8px_24px_-8px_var(--glow-violet)]">
          <Trophy className="animate-trophy h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold tracking-wider text-accent uppercase">
            {month} referral leaderboard{prize ? ` · ${prize}` : ""}
          </p>
          <div key={i} className="animate-leader-in mt-1 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1" aria-live="off">
            <span className={cn("tabular text-lg font-bold", MEDAL[i] ?? "text-muted")}>#{i + 1}</span>
            {slot ? (
              <>
                <span className="truncate text-base font-semibold sm:text-lg" data-testid="banner-name">
                  {slot.name}
                </span>
                <TierBadge level={slot.level} name={slot.tierName} />
                <span className="text-xs text-muted">
                  {slot.count} referral{slot.count === 1 ? "" : "s"}
                </span>
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5 truncate text-sm font-medium text-muted sm:text-base" data-testid="banner-empty">
                <UserPlus className="h-4 w-4 shrink-0 text-accent" />
                Your name could be here — invite friends to win
              </span>
            )}
          </div>
          <div className="mt-2 flex gap-1" aria-hidden>
            {slots.map((_, n) => (
              <span
                key={n}
                className={cn(
                  "h-1 flex-1 rounded-full transition-colors duration-500",
                  n === i ? "bg-accent" : "bg-line-strong",
                )}
              />
            ))}
          </div>
        </div>
        <ChevronRight className="h-5 w-5 shrink-0 text-muted transition-transform group-hover:translate-x-0.5" />
      </div>
    </Link>
  );
}
