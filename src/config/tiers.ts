import type { TierConfig } from "@/lib/tiers";

/**
 * Default tier, referral and leaderboard settings for a fresh install.
 * The fee discount, withdrawal review,
 * support and referral discounts are listed automatically on the tier pages;
 * `benefits` holds any extra lines. Everything here is editable in Admin -> Referrals & tiers. The terms are a
 * starting point and should be reviewed by your legal adviser before launch.
 */
const commonTerms = (name: string, threshold: string) =>
  [
    `${name} status is based on the total value of your approved real deposits to Trade In Orbit${threshold}. Each deposit counts at its US dollar value on the day it was approved. Simulated money, demo balances, bonuses, credits from Trade In Orbit and transfers between your own accounts don't count.`,
    "Your tier goes up automatically when your approved deposits reach the next threshold. Withdrawals don't lower your tier.",
    "Tier benefits are fee discounts and service priorities. They are never paid as cash, can't be withdrawn and have no cash value.",
    "When more than one discount applies (for example your tier discount and a referral discount), you get the single best discount, not the sum.",
    "Faster withdrawal review and priority support mean your requests are placed ahead of lower tiers in our review and support queues. All withdrawals still go through the same security and compliance checks.",
    "Trade In Orbit may change tier thresholds and benefits with notice, and may remove a tier or bonus obtained through abuse, duplicate accounts or self-referral.",
  ].join("\n\n");

export const DEFAULT_TIERS: {
  levels: TierConfig[];
  referral: { enabled: boolean; welcomeDays: number; rewardDays: number };
  leaderboard: { enabled: boolean; prizes: { pct: number; days: number }[] };
} = {
  levels: [
    {
      name: "Bronze",
      minDepositsUsd: 0,
      feeDiscountPct: 0,
      referralWelcomePct: 50,
      referralRewardPct: 25,
      withdrawalReview: "Standard review queue",
      support: "Standard support",
      summary: "Your starting tier, with your own referral code.",
      benefits: ["Your own referral code and share link", "Compete for monthly referral leaderboard prizes"],
      terms: commonTerms("Bronze", ""),
    },
    {
      name: "Silver",
      minDepositsUsd: 100_000,
      feeDiscountPct: 10,
      referralWelcomePct: 55,
      referralRewardPct: 30,
      withdrawalReview: "Priority review queue",
      support: "Priority support",
      summary: "Lower fees and priority handling.",
      benefits: ["Silver badge on your profile"],
      terms: commonTerms("Silver", " of $100,000 or more"),
    },
    {
      name: "Gold",
      minDepositsUsd: 250_000,
      feeDiscountPct: 20,
      referralWelcomePct: 60,
      referralRewardPct: 35,
      withdrawalReview: "Fast-track review queue",
      support: "Priority support, answered first",
      summary: "Our most active members.",
      benefits: ["Gold badge on your profile"],
      terms: commonTerms("Gold", " of $250,000 or more"),
    },
    {
      name: "Platinum",
      minDepositsUsd: 500_000,
      feeDiscountPct: 35,
      referralWelcomePct: 75,
      referralRewardPct: 50,
      withdrawalReview: "Top-priority review queue",
      support: "Top-priority support",
      summary: "Our highest tier.",
      benefits: ["Platinum badge on your profile"],
      terms: commonTerms("Platinum", " of $500,000 or more, or membership approved by Trade In Orbit"),
    },
  ],
  referral: { enabled: true, welcomeDays: 30, rewardDays: 30 },
  leaderboard: {
    enabled: true,
    prizes: [
      { pct: 100, days: 30 },
      { pct: 50, days: 30 },
      { pct: 50, days: 30 },
    ],
  },
};
