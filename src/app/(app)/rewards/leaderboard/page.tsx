import type { Metadata } from "next";
import Link from "next/link";
import { Gift, Trophy, UserPlus } from "lucide-react";
import { PageHeader, PageStack, Panel } from "@/components/app/ui";
import { TierBadge } from "@/components/tiers/tier-badge";
import { RewardsNav } from "@/components/tiers/rewards-nav";
import { LeaderboardBanner } from "@/components/tiers/leaderboard-banner";
import { requireUser } from "@/server/auth/dal";
import { leaderboardView } from "@/server/leaderboard";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Referral leaderboard" };

const MEDAL = ["from-amber-300 to-amber-500", "from-slate-200 to-slate-400", "from-[#e0a070] to-[#b4693a]"];

export default async function LeaderboardPage() {
  const { user } = await requireUser("/rewards/leaderboard");
  const board = await leaderboardView();
  const slots = Array.from({ length: 10 }, (_, i) => board.leaders.find((l) => l.rank === i + 1) ?? null);
  const myRank = board.leaders.find((l) => l.userId === user.id)?.rank ?? null;

  return (
    <PageStack>
      <PageHeader
        title="Referral leaderboard"
        subtitle={`${board.label}: the top 10 members by friends who were verified and made a first deposit this month.`}
      />
      <RewardsNav current="/rewards/leaderboard" />

      {!board.enabled ? (
        <Panel>
          <p className="text-sm text-muted">The leaderboard is paused at the moment.</p>
        </Panel>
      ) : (
        <>
          <LeaderboardBanner
            month={board.label}
            leaders={board.leaders.map(({ rank, name, level, tierName, count }) => ({ rank, name, level, tierName, count }))}
            prize={board.prizes[0]?.text ? `#1 wins ${board.prizes[0].text.toLowerCase()}` : null}
          />

          <div className="grid gap-4 sm:gap-6 lg:grid-cols-3">
            <Panel
              className="lg:col-span-2"
              title={
                <span className="flex items-center gap-2">
                  <Trophy className="h-4 w-4 text-accent" /> Top 10
                </span>
              }
              description={myRank ? `You're #${myRank} this month.` : undefined}
            >
              <ol className="space-y-2" data-testid="leaderboard">
                {slots.map((l, i) => (
                  <li
                    key={i}
                    className={cn(
                      "flex items-center gap-3 rounded-xl border px-3 py-3 sm:px-4",
                      l && l.userId === user.id ? "border-accent-violet/50 bg-accent-violet/10" : "border-line",
                    )}
                    data-testid={l ? "leader-row" : "leader-empty"}
                  >
                    <span
                      className={cn(
                        "tabular grid h-9 w-9 shrink-0 place-items-center rounded-full text-sm font-bold",
                        i < 3 ? cn("bg-gradient-to-br text-slate-900", MEDAL[i]) : "bg-surface-strong text-muted",
                      )}
                    >
                      {i + 1}
                    </span>
                    {l ? (
                      <>
                        <span className="min-w-0 flex-1 truncate font-semibold">{l.name}</span>
                        <TierBadge level={l.level} name={l.tierName} />
                        <span className="tabular w-20 shrink-0 text-right text-sm text-muted">
                          {l.count} referral{l.count === 1 ? "" : "s"}
                        </span>
                      </>
                    ) : (
                      <span className="flex min-w-0 flex-1 items-center gap-2 text-sm text-muted">
                        <UserPlus className="h-4 w-4 shrink-0 text-accent" />
                        <span className="truncate">Your name could be here — invite friends to win</span>
                      </span>
                    )}
                  </li>
                ))}
              </ol>
              <p className="mt-4 text-xs leading-relaxed text-subtle">
                Rankings come only from real referrals: a friend counts in the month they are verified and their first
                deposit is approved. Ties go to whoever got there first. Names are shortened, and members can hide
                themselves. Self-referrals, duplicate accounts and suspicious activity are excluded.
              </p>
            </Panel>

            <Panel
              title={
                <span className="flex items-center gap-2">
                  <Gift className="h-4 w-4 text-accent" /> Prizes
                </span>
              }
              description="Granted automatically when the month ends. Prizes are trading-fee discounts, not cash."
            >
              {board.prizes.filter((p) => p.text).length === 0 ? (
                <p className="text-sm text-muted">No prizes this month.</p>
              ) : (
                <ul className="space-y-2 text-sm" data-testid="prizes">
                  {board.prizes
                    .filter((p) => p.text)
                    .map((p) => (
                      <li key={p.rank} className="flex items-start gap-3 rounded-xl bg-surface-strong px-3 py-3">
                        <span className="tabular font-bold text-accent">#{p.rank}</span>
                        <span>{p.text}</span>
                      </li>
                    ))}
                </ul>
              )}
              <Link href="/rewards" className="mt-4 inline-block text-sm font-semibold text-accent hover:underline">
                Get your referral code
              </Link>
            </Panel>
          </div>
        </>
      )}
    </PageStack>
  );
}
