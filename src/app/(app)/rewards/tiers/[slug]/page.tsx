import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Check } from "lucide-react";
import { PageHeader, PageStack, Panel } from "@/components/app/ui";
import { ButtonLink } from "@/components/ui/button";
import { TierBadge } from "@/components/tiers/tier-badge";
import { requireUser } from "@/server/auth/dal";
import { tierSettings, tierStatus } from "@/server/tiers";
import { formatUsd0, levelOf, PLATINUM, tierBenefitLines } from "@/lib/tiers";

export async function generateMetadata({ params }: PageProps<"/rewards/tiers/[slug]">): Promise<Metadata> {
  const level = levelOf((await params).slug);
  if (level < 0) return { title: "Tier" };
  return { title: `${(await tierSettings()).levels[level].name} tier` };
}

/** One tier's full terms and benefits (text editable in admin). */
export default async function TierDetailPage({ params }: PageProps<"/rewards/tiers/[slug]">) {
  const { user } = await requireUser("/rewards/tiers");
  const level = levelOf((await params).slug);
  if (level < 0) notFound();
  const status = await tierStatus(user.id);
  const t = status.levels[level];

  return (
    <PageStack>
      <Link href="/rewards/tiers" className="inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
        <ArrowLeft className="h-4 w-4" /> Tiers &amp; benefits
      </Link>
      <PageHeader
        title={`${t.name} tier`}
        badge={<TierBadge level={level} name={t.name} size="md" />}
        subtitle={
          t.minDepositsUsd === 0
            ? "Every member starts here."
            : `Reached with ${formatUsd0(t.minDepositsUsd)} or more in approved deposits.`
        }
      />
      {level === status.level && (
        <p className="rounded-xl bg-up/10 px-4 py-3 text-sm text-up" data-testid="tier-current">
          This is your current tier.
        </p>
      )}
      <Panel title="Benefits">
        <ul className="space-y-2 text-sm">
          {tierBenefitLines(t, status.referral).map((b) => (
            <li key={b} className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-up" />
              <span>{b}</span>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Terms">
        <div className="space-y-3 text-sm leading-relaxed text-muted" data-testid="tier-terms">
          {(t.terms || "No additional terms.").split(/\n{2,}/).map((p, i) => (
            <p key={i} className="whitespace-pre-line">
              {p}
            </p>
          ))}
        </div>
      </Panel>
      {level === PLATINUM && status.level < PLATINUM && (
        <ButtonLink href="/rewards/tiers/request" className="self-start" data-testid="request-platinum">
          Request {t.name} membership
        </ButtonLink>
      )}
    </PageStack>
  );
}
