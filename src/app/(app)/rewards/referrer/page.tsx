import type { Metadata } from "next";
import { CalendarDays, Gem, Users } from "lucide-react";
import { EmptyState, PageHeader, PageStack, Panel } from "@/components/app/ui";
import { ButtonLink } from "@/components/ui/button";
import { LocalTime } from "@/components/ui/local-time";
import { TierBadge } from "@/components/tiers/tier-badge";
import { requireUser } from "@/server/auth/dal";
import { referrerProfile } from "@/server/referrals";
import { tierStatus } from "@/server/tiers";
import { PLATINUM } from "@/lib/tiers";

export const metadata: Metadata = { title: "Your referrer" };

/**
 * Public profile of the member whose code this customer signed up with:
 * display name and tier only, plus join date / referral count if Trade In
 * Orbit switched those on. No balances, trades or private details.
 */
export default async function ReferrerPage() {
  const { user } = await requireUser("/rewards/referrer");
  const [profile, mine] = await Promise.all([referrerProfile(user.id), tierStatus(user.id)]);
  const platinum = mine.levels[PLATINUM].name;

  return (
    <PageStack>
      <PageHeader title="Your referrer" subtitle="The member whose referral code you joined with." />
      {!profile ? (
        <Panel>
          <EmptyState
            icon={<Users className="h-5 w-5" />}
            title="You didn't join with a referral code"
            body="Referral codes can only be entered when signing up."
          />
        </Panel>
      ) : (
        <Panel className="max-w-xl" aria-label="Referrer profile">
          <div className="flex flex-wrap items-center gap-3" data-testid="referrer-profile">
            <span className="bg-brand grid h-14 w-14 place-items-center rounded-full text-lg font-semibold text-white">
              {profile.displayName.slice(0, 1)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-xl font-semibold" data-testid="referrer-name">
                {profile.displayName}
              </p>
              <TierBadge level={profile.level} name={profile.tierName} size="md" className="mt-1" />
            </div>
          </div>
          {(profile.joinedAt || profile.referralCount !== null) && (
            <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-2">
              {profile.joinedAt && (
                <div className="rounded-xl bg-surface-strong px-4 py-3" data-testid="referrer-joined">
                  <dt className="flex items-center gap-1.5 text-xs text-muted">
                    <CalendarDays className="h-3.5 w-3.5" /> Member since
                  </dt>
                  <dd className="mt-1 font-semibold">
                    <LocalTime date={profile.joinedAt} />
                  </dd>
                </div>
              )}
              {profile.referralCount !== null && (
                <div className="rounded-xl bg-surface-strong px-4 py-3" data-testid="referrer-count">
                  <dt className="flex items-center gap-1.5 text-xs text-muted">
                    <Users className="h-3.5 w-3.5" /> Verified referrals
                  </dt>
                  <dd className="tabular mt-1 font-semibold">{profile.referralCount}</dd>
                </div>
              )}
            </dl>
          )}
          <p className="mt-5 text-xs text-subtle">
            Profiles show a shortened name and tier only. Balances and activity are always private.
          </p>
        </Panel>
      )}
      {mine.level < PLATINUM && (
        <Panel className="max-w-xl">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-sm">
              <Gem className="h-4 w-4 text-accent" /> Interested in {platinum} membership?
            </p>
            <ButtonLink href="/rewards/tiers/request" size="sm" data-testid="request-platinum">
              Request {platinum} membership
            </ButtonLink>
          </div>
        </Panel>
      )}
    </PageStack>
  );
}
