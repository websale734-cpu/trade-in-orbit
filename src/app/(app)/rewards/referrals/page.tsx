import type { Metadata } from "next";
import { BadgeCheck, Clock, UserPlus, Users } from "lucide-react";
import { LocalTime } from "@/components/ui/local-time";
import { EmptyState, PageHeader, PageStack, Panel, StatCard } from "@/components/app/ui";
import { CopyButton } from "@/components/ui/copy-button";
import { RewardsNav } from "@/components/tiers/rewards-nav";
import { requireUser } from "@/server/auth/dal";
import { ensureReferralCode } from "@/server/rewards";
import { myReferrals } from "@/server/referrals";
import { siteConfig } from "@/config/site";
import { cn } from "@/lib/utils";
import { OptOutForm } from "./opt-out-form";

export const metadata: Metadata = { title: "My referrals" };

const TONE = {
  QUALIFIED: "bg-up/10 text-up",
  PENDING: "bg-warn/15 text-warn",
  BLOCKED: "bg-down/10 text-down",
} as const;

export default async function MyReferralsPage() {
  const { user } = await requireUser("/rewards/referrals");
  const [code, rows] = await Promise.all([ensureReferralCode(user.id), myReferrals(user.id)]);
  const qualified = rows.filter((r) => r.status === "QUALIFIED").length;
  const pending = rows.filter((r) => r.status === "PENDING").length;
  const link = `${siteConfig.url}/r/${code}`;

  return (
    <PageStack>
      <PageHeader title="My referrals" subtitle="Everyone who joined with your code, and where they are." />
      <RewardsNav current="/rewards/referrals" />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-6">
        <StatCard label="Joined with your code" value={rows.length} icon={<Users className="h-4 w-4" />} />
        <StatCard
          label="Qualified"
          value={qualified}
          hint="Verified and made a first deposit"
          icon={<BadgeCheck className="h-4 w-4" />}
        />
        <StatCard label="Pending" value={pending} hint="Not verified or no deposit yet" icon={<Clock className="h-4 w-4" />} />
      </div>

      <Panel title="People you referred">
        {rows.length === 0 ? (
          <EmptyState
            icon={<UserPlus className="h-5 w-5" />}
            title="No referrals yet"
            body={`Share your code ${code} or your link with friends. They'll get a welcome discount on trading fees.`}
            action={<CopyButton value={link} label="Copy link" />}
          />
        ) : (
          <ul className="divide-y divide-line text-sm" data-testid="my-referrals">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{r.name}</span>
                  <span className="block text-xs text-muted">
                    Joined <LocalTime date={r.joinedAt} /> · {r.step}
                  </span>
                </span>
                <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold", TONE[r.status])}>
                  {r.statusLabel}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-xs leading-relaxed text-subtle">
          Names are shortened for privacy. You never see other people&apos;s balances or activity.
        </p>
      </Panel>

      <Panel title="Leaderboard" description="Qualified referrals each month count towards the referral leaderboard.">
        <OptOutForm optedOut={user.leaderboardOptOut} />
      </Panel>
    </PageStack>
  );
}
