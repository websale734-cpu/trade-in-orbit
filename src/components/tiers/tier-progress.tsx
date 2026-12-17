import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { TierBadge } from "./tier-badge";
import { formatUsd0 } from "@/lib/tiers";
import type { TierStatus } from "@/server/tiers";
import { cn } from "@/lib/utils";

/** Tier badge, progress bar and "$X more to reach Gold". */
export function TierProgress({
  status,
  className,
  compact = false,
}: {
  status: Pick<TierStatus, "level" | "tier" | "next" | "remainingUsd" | "progressPct" | "depositsUsd" | "override">;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div className={cn("min-w-0", className)} data-testid="tier-progress">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <TierBadge level={status.level} name={status.tier.name} size={compact ? "sm" : "md"} />
          {!compact && status.tier.feeDiscountPct > 0 && (
            <span className="text-sm text-muted">{status.tier.feeDiscountPct}% off trading fees</span>
          )}
        </div>
        <Link href="/rewards/tiers" className="inline-flex items-center text-xs font-semibold text-accent hover:underline">
          Tiers &amp; benefits <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>
      <div
        className="mt-3 h-2 overflow-hidden rounded-full bg-surface-strong"
        role="progressbar"
        aria-valuenow={Math.round(status.progressPct)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={status.next ? `Progress to ${status.next.name}` : "Top tier reached"}
      >
        <div className="bg-brand h-full rounded-full" style={{ width: `${status.progressPct}%` }} />
      </div>
      <p className="mt-2 text-sm text-muted" data-testid="tier-next">
        {status.next ? (
          <>
            <span className="tabular font-semibold text-fg">{formatUsd0(status.remainingUsd)}</span> more in approved
            deposits to reach {status.next.name}
          </>
        ) : (
          "You're in our top tier."
        )}
      </p>
    </div>
  );
}
