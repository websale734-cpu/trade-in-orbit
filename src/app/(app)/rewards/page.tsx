import type { Metadata } from "next";
import Link from "next/link";
import { BadgeCheck, ChevronRight, Clock, Gift, Percent, UserPlus } from "lucide-react";
import { CopyButton } from "@/components/ui/copy-button";
import { LocalTime } from "@/components/ui/local-time";
import { PageHeader, PageStack, Panel, StatCard } from "@/components/app/ui";
import { TierBadge } from "@/components/tiers/tier-badge";
import { TierProgress } from "@/components/tiers/tier-progress";
import { RewardsNav } from "@/components/tiers/rewards-nav";
import { LeaderboardBanner } from "@/components/tiers/leaderboard-banner";
import { requireUser } from "@/server/auth/dal";
import { ensureReferralCode } from "@/server/rewards";
import { myReferrals } from "@/server/referrals";
import { activeGrants, tierStatus } from "@/server/tiers";
import { leaderboardView } from "@/server/leaderboard";
import { db } from "@/server/db";
import { bestDiscount } from "@/lib/tiers";
import { siteConfig } from "@/config/site";

export const metadata: Metadata = { title: "Rewards" };

export default async function RewardsPage() {
  const { user } = await requireUser("/rewards");
  const [code, status, referrals, grants, board, referredBy] = await Promise.all([
    ensureReferralCode(user.id),
    tierStatus(user.id),
    myReferrals(user.id),
    activeGrants(user.id),
    leaderboardView(),
    db.referral.findUnique({ where: { refereeId: user.id }, select: { status: true } }),
  ]);
  const link = `${siteConfig.url}/r/${code}`;
  const discount = bestDiscount(status.tier, grants);
  const qualified = referrals.filter((r) => r.status === "QUALIFIED").length;
  const pending = referrals.filter((r) => r.status === "PENDING").length;

  return (
    <PageStack>
      <PageHeader
        title="Rewards"
        badge={<TierBadge level={status.level} name={status.tier.name} size="md" />}
        subtitle="Invite friends, move up the tiers and lower your trading fees. Every reward is a fee discount, never cash."
      />
      <RewardsNav current="/rewards" />

      {board.enabled && (
        <LeaderboardBanner
          month={board.label}
          leaders={board.leaders.map(({ rank, name, level, tierName, count }) => ({ rank, name, level, tierName, count }))}
          prize={board.prizes[0]?.text ? `#1 wins ${board.prizes[0].text.toLowerCase()}` : null}
        />
      )}

      <div className="grid gap-4 sm:gap-6 lg:grid-cols-2">
        <Panel
          title={
            <span className="flex items-center gap-2">
              <Gift className="h-4 w-4 text-accent" /> Your referral code
            </span>
          }
          description={
            <>
              Friends who join with your code get{" "}
              <strong className="text-fg">
                {status.tier.referralWelcomePct}% off trading fees for {status.referral.welcomeDays} days
              </strong>
              . When a friend is verified and makes a first deposit, you get{" "}
              <strong className="text-fg">
                {status.tier.referralRewardPct}% off for {status.referral.rewardDays} days
              </strong>
              .
            </>
          }
        >
          <div className="flex flex-wrap items-center gap-3">
            <span
              className="tabular rounded-xl border border-line bg-surface-strong px-4 py-2.5 font-mono text-xl font-semibold tracking-widest"
              data-testid="referral-code"
            >
              {code}
            </span>
            <CopyButton value={code} label="Copy code" />
          </div>
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
            <code
              className="tabular min-w-0 flex-1 truncate rounded-xl border border-line bg-surface-strong px-4 py-3 text-sm"
              data-testid="referral-link"
            >
              {link}
            </code>
            <CopyButton value={link} label="Copy link" />
          </div>
          {!status.referral.enabled && (
            <p className="mt-3 rounded-lg bg-warn/10 px-3 py-2 text-sm text-warn">
              New referrals are paused at the moment. Your code will work again when the program resumes.
            </p>
          )}
          <p className="mt-3 text-xs leading-relaxed text-subtle">
            Discounts don&apos;t stack: the best one applies. Self-referrals and duplicate accounts don&apos;t qualify.
            Amounts are set by Trade In Orbit and may change.
          </p>
        </Panel>

        <Panel
          title="Your tier"
          description="Based on your total approved deposits. Simulated money and bonuses don't count."
        >
          <TierProgress status={status} />
          {referredBy && (
            <Link
              href="/rewards/referrer"
              className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-line px-4 py-3 text-sm hover:bg-surface-strong"
            >
              <span>See who referred you</span>
              <ChevronRight className="h-4 w-4 text-muted" />
            </Link>
          )}
        </Panel>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:gap-6 lg:grid-cols-4">
        <StatCard label="Friends joined" value={referrals.length} icon={<UserPlus className="h-4 w-4" />} />
        <StatCard label="Qualified" value={qualified} icon={<BadgeCheck className="h-4 w-4" />} />
        <StatCard label="Pending" value={pending} icon={<Clock className="h-4 w-4" />} />
        <StatCard
          label="Your fee discount now"
          value={`${discount.pct}%`}
          hint={discount.pct > 0 ? discount.label : "Standard fees"}
          icon={<Percent className="h-4 w-4" />}
        />
      </div>

      <Panel
        title="Active bonuses"
        description="Time-limited fee discounts from referrals and leaderboard prizes."
        action={
          <Link href="/rewards/referrals" className="text-sm font-semibold text-accent hover:underline">
            My referrals
          </Link>
        }
      >
        {grants.length === 0 ? (
          <p className="text-sm text-muted">No active bonuses right now. Invite a friend to earn one.</p>
        ) : (
          <ul className="divide-y divide-line text-sm" data-testid="active-grants">
            {grants.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="font-medium">{g.description}</span>
                <span className="text-xs text-muted">
                  until <LocalTime date={g.endsAt.toISOString()} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </PageStack>
  );
}
