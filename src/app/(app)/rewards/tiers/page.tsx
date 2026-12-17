import type { Metadata } from "next";
import Link from "next/link";
import { Check, Gem } from "lucide-react";
import { PageHeader, PageStack, Panel } from "@/components/app/ui";
import { ButtonLink } from "@/components/ui/button";
import { TierBadge } from "@/components/tiers/tier-badge";
import { TierProgress } from "@/components/tiers/tier-progress";
import { RewardsNav } from "@/components/tiers/rewards-nav";
import { requireUser } from "@/server/auth/dal";
import { tierStatus } from "@/server/tiers";
import { db } from "@/server/db";
import { formatUsd0, PLATINUM, TIER_SLUGS, tierBenefitLines } from "@/lib/tiers";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Tiers & benefits" };

export default async function TiersPage() {
  const { user } = await requireUser("/rewards/tiers");
  const [status, openRequest] = await Promise.all([
    tierStatus(user.id),
    db.tierRequest.findFirst({ where: { userId: user.id, status: "PENDING" }, select: { createdAt: true } }),
  ]);

  return (
    <PageStack>
      <PageHeader
        title="Tiers & benefits"
        subtitle="Your tier goes up automatically as your approved deposits grow. Benefits are fee discounts and priority service, never cash."
      />
      <RewardsNav current="/rewards/tiers" />

      <Panel title="Where you are">
        <TierProgress status={status} />
        {status.override !== null && (
          <p className="mt-3 text-xs text-muted">Your tier was set by Trade In Orbit.</p>
        )}
      </Panel>

      <div className="grid gap-4 sm:gap-6 md:grid-cols-2 xl:grid-cols-4" data-testid="tier-list">
        {status.levels.map((t, level) => {
          const current = level === status.level;
          return (
            <section
              key={level}
              className={cn(
                "glass flex min-w-0 flex-col rounded-[var(--radius-card)] p-5 sm:p-6",
                current && "ring-2 ring-accent-violet/50",
              )}
              aria-current={current ? "true" : undefined}
              data-testid={`tier-card-${TIER_SLUGS[level]}`}
            >
              <div className="flex items-center justify-between gap-2">
                <TierBadge level={level} name={t.name} size="md" />
                {current && <span className="text-xs font-semibold text-accent">Your tier</span>}
              </div>
              <p className="mt-3 text-sm text-muted">
                {t.minDepositsUsd === 0 ? "Every member starts here" : `From ${formatUsd0(t.minDepositsUsd)} in approved deposits`}
              </p>
              {t.summary && <p className="mt-1 text-sm">{t.summary}</p>}
              <ul className="mt-4 flex-1 space-y-2 text-sm">
                {tierBenefitLines(t, status.referral).map((b) => (
                  <li key={b} className="flex gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-up" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
              <ButtonLink
                href={`/rewards/tiers/${TIER_SLUGS[level]}`}
                variant="secondary"
                size="sm"
                className="mt-5"
              >
                See full terms &amp; benefits
              </ButtonLink>
            </section>
          );
        })}
      </div>

      {status.level < PLATINUM && (
        <Panel
          title={
            <span className="flex items-center gap-2">
              <Gem className="h-4 w-4 text-accent" /> Request {status.levels[PLATINUM].name} membership
            </span>
          }
          description={`Think you should be ${status.levels[PLATINUM].name}? Tell us why and our team will review it.`}
        >
          {openRequest ? (
            <p className="text-sm text-muted" data-testid="request-pending">
              Your request is waiting for review. We&apos;ll email you when it&apos;s decided.
            </p>
          ) : (
            <ButtonLink href="/rewards/tiers/request" data-testid="request-platinum">
              Request {status.levels[PLATINUM].name} membership
            </ButtonLink>
          )}
        </Panel>
      )}
      <p className="text-xs text-subtle">
        Questions about tiers? <Link href="/support" className="text-accent hover:underline">Contact support</Link>.
      </p>
    </PageStack>
  );
}
