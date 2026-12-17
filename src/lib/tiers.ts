/**
 * Account tiers, referral discounts and the referral leaderboard: pure rules
 * shared by the server and the pages (no database, unit-tested in
 * tests/unit/tiers.test.ts).
 *
 * Tiers are levels 0..3 (Bronze, Silver, Gold, Platinum). Names, thresholds,
 * benefits and terms come from admin settings. A tier is reached from the
 * customer's total APPROVED real deposits; simulated money and admin credits
 * never count.
 */

export const TIER_COUNT = 4;
export const TIER_SLUGS = ["bronze", "silver", "gold", "platinum"] as const;
export type TierSlug = (typeof TIER_SLUGS)[number];
export const PLATINUM = 3;

export type TierConfig = {
  name: string;
  /** Total approved real deposits (USD) needed to reach this tier. */
  minDepositsUsd: number;
  /** Percentage off trading fees for everyone in this tier. */
  feeDiscountPct: number;
  /** Welcome discount a new customer gets when they sign up with this tier's referral code. */
  referralWelcomePct: number;
  /** Discount the referrer earns when someone they referred qualifies. */
  referralRewardPct: number;
  withdrawalReview: string;
  support: string;
  summary: string;
  benefits: string[];
  terms: string;
};

export function levelOf(slug: string): number {
  return TIER_SLUGS.indexOf(slug as TierSlug);
}

/** Highest tier whose threshold the deposits reach (thresholds ascending, Bronze = 0). */
export function tierForDeposits(levels: Pick<TierConfig, "minDepositsUsd">[], depositsUsd: number): number {
  let level = 0;
  levels.forEach((t, i) => {
    if (depositsUsd >= t.minDepositsUsd) level = i;
  });
  return level;
}

/** Progress towards the next tier. Null `next` when already at the top. */
export function tierProgress(levels: Pick<TierConfig, "minDepositsUsd">[], depositsUsd: number, level: number) {
  const next = level + 1 < levels.length ? level + 1 : null;
  if (next === null) return { next: null, remainingUsd: 0, pct: 100 };
  const from = levels[level].minDepositsUsd;
  const to = levels[next].minDepositsUsd;
  const remainingUsd = Math.max(0, to - depositsUsd);
  const pct = to > from ? Math.min(100, Math.max(0, ((depositsUsd - from) / (to - from)) * 100)) : 100;
  return { next, remainingUsd, pct };
}

/**
 * Public display name: first name and last initial ("Jane D."). Never the full
 * name, email or anything else about the customer.
 */
export function displayName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Member";
  const first = parts[0].slice(0, 20);
  const initial = parts.length > 1 ? ` ${parts[parts.length - 1][0].toUpperCase()}.` : "";
  return first[0].toUpperCase() + first.slice(1) + initial;
}

export type DiscountGrant = { pct: number; startsAt: Date; endsAt: Date; kind: string; description: string };
export type DiscountSource = { pct: number; source: "tier" | "grant" | "none"; label: string; endsAt: Date | null };

/**
 * The customer's trading-fee discount right now. Discounts don't stack: the
 * single best one applies (tier discount or an active bonus), capped at 100%.
 */
export function bestDiscount(
  tier: { name: string; feeDiscountPct: number },
  grants: DiscountGrant[],
  now = new Date(),
): DiscountSource {
  let best: DiscountSource =
    tier.feeDiscountPct > 0
      ? { pct: tier.feeDiscountPct, source: "tier", label: `${tier.name} tier`, endsAt: null }
      : { pct: 0, source: "none", label: "Standard fees", endsAt: null };
  for (const g of grants) {
    if (g.startsAt > now || g.endsAt <= now) continue;
    if (g.pct > best.pct) best = { pct: g.pct, source: "grant", label: g.description, endsAt: g.endsAt };
  }
  return { ...best, pct: Math.min(100, Math.max(0, best.pct)) };
}

/** Start of a new reward window: right after the customer's latest window of the same kind, or now. */
export function stackedStart(existingEnds: Date[], now = new Date()): Date {
  const latest = existingEnds.reduce<Date | null>((m, d) => (!m || d > m ? d : m), null);
  return latest && latest > now ? latest : now;
}

// ---------------------------------------------------------------------------
// Leaderboard months (UTC)
// ---------------------------------------------------------------------------

export function monthKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function monthRange(key: string): { start: Date; end: Date } {
  const [y, m] = key.split("-").map(Number);
  return { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 1)) };
}

export function previousMonth(key: string): string {
  const { start } = monthRange(key);
  return monthKey(new Date(start.getTime() - 86_400_000));
}

export function monthLabel(key: string): string {
  return monthRange(key).start.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

export type LeaderRow = { userId: string; count: number; lastAt: Date };

/**
 * Rank by number of qualified referrals; ties go to whoever reached the count
 * first. Top `size` only. Rankings come only from recorded referrals.
 */
export function rankLeaders(rows: LeaderRow[], size = 10): (LeaderRow & { rank: number })[] {
  return [...rows]
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count || a.lastAt.getTime() - b.lastAt.getTime() || a.userId.localeCompare(b.userId))
    .slice(0, size)
    .map((r, i) => ({ ...r, rank: i + 1 }));
}

// ---------------------------------------------------------------------------
// Duplicate-account signals
// ---------------------------------------------------------------------------

/**
 * Canonical mailbox for spotting the same person behind two emails:
 * lower-case, "+tag" removed, and dots removed for Gmail.
 */
export function canonicalEmail(email: string): string {
  const [local0, domain0] = email.trim().toLowerCase().split("@");
  if (!domain0) return email.trim().toLowerCase();
  const domain = domain0 === "googlemail.com" ? "gmail.com" : domain0;
  let local = local0.split("+")[0];
  if (domain === "gmail.com") local = local.replace(/\./g, "");
  return `${local}@${domain}`;
}

export function isReferralCodeFormat(code: string): boolean {
  return /^[A-Z2-9]{8}$/.test(code);
}

export function formatUsd0(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

/** Every benefit of a tier as plain lines: the configured numbers first, then any extra lines. */
export function tierBenefitLines(t: TierConfig, referral: { welcomeDays: number; rewardDays: number }): string[] {
  return [
    t.feeDiscountPct > 0 ? `${t.feeDiscountPct}% off trading fees` : "Standard trading fees",
    `Withdrawals: ${t.withdrawalReview}`,
    `Support: ${t.support}`,
    ...(t.referralWelcomePct > 0
      ? [`Friends who join with your code get ${t.referralWelcomePct}% off trading fees for ${referral.welcomeDays} days`]
      : []),
    ...(t.referralRewardPct > 0
      ? [
          `You get ${t.referralRewardPct}% off trading fees for ${referral.rewardDays} days for each friend who verifies and makes a first deposit`,
        ]
      : []),
    ...t.benefits,
  ];
}
