import { describe, expect, it } from "vitest";
import {
  bestDiscount,
  canonicalEmail,
  displayName,
  isReferralCodeFormat,
  levelOf,
  monthKey,
  monthRange,
  previousMonth,
  rankLeaders,
  stackedStart,
  tierBenefitLines,
  tierForDeposits,
  tierProgress,
} from "@/lib/tiers";
import { DEFAULT_TIERS } from "@/config/tiers";

const levels = DEFAULT_TIERS.levels;

describe("tiers from approved deposits", () => {
  it("starts everyone at Bronze and upgrades at each threshold", () => {
    expect(tierForDeposits(levels, 0)).toBe(0);
    expect(tierForDeposits(levels, 99_999.99)).toBe(0);
    expect(tierForDeposits(levels, 100_000)).toBe(1);
    expect(tierForDeposits(levels, 249_999)).toBe(1);
    expect(tierForDeposits(levels, 250_000)).toBe(2);
    expect(tierForDeposits(levels, 500_000)).toBe(3);
    expect(tierForDeposits(levels, 9e9)).toBe(3);
  });

  it("reports what's left to the next tier", () => {
    expect(tierProgress(levels, 40_000, 0)).toEqual({ next: 1, remainingUsd: 60_000, pct: 40 });
    expect(tierProgress(levels, 175_000, 1)).toEqual({ next: 2, remainingUsd: 75_000, pct: 50 });
    expect(tierProgress(levels, 600_000, 3)).toEqual({ next: null, remainingUsd: 0, pct: 100 });
    // A manual override above the deposits never shows a negative bar.
    expect(tierProgress(levels, 10_000, 2).pct).toBe(0);
  });

  it("maps slugs to levels", () => {
    expect(levelOf("platinum")).toBe(3);
    expect(levelOf("diamond")).toBe(-1);
  });

  it("lists the configured numbers as benefits", () => {
    const lines = tierBenefitLines(levels[2], { welcomeDays: 30, rewardDays: 30 });
    expect(lines[0]).toBe("20% off trading fees");
    expect(lines.some((l) => l.includes("60% off trading fees for 30 days"))).toBe(true);
    expect(lines.at(-1)).toBe("Gold badge on your profile");
  });
});

describe("fee discounts", () => {
  const now = new Date("2026-12-17T12:00:00Z");
  const grant = (pct: number, from: string, to: string, description = `${pct}%`) => ({
    pct,
    startsAt: new Date(from),
    endsAt: new Date(to),
    kind: "REFERRAL_WELCOME",
    description,
  });

  it("uses the single best discount, never the sum", () => {
    const d = bestDiscount({ name: "Silver", feeDiscountPct: 10 }, [grant(50, "2026-12-01", "2026-12-31", "Welcome")], now);
    expect(d).toMatchObject({ pct: 50, source: "grant", label: "Welcome" });
  });

  it("ignores expired and future bonuses", () => {
    const d = bestDiscount(
      { name: "Gold", feeDiscountPct: 20 },
      [grant(100, "2026-11-01", "2026-12-01"), grant(75, "2026-12-20", "2027-01-20")],
      now,
    );
    expect(d).toMatchObject({ pct: 20, source: "tier", label: "Gold tier" });
  });

  it("has no discount at Bronze without bonuses", () => {
    expect(bestDiscount({ name: "Bronze", feeDiscountPct: 0 }, [], now)).toMatchObject({ pct: 0, source: "none" });
  });

  it("stacks reward windows end to end", () => {
    expect(stackedStart([], now)).toEqual(now);
    expect(stackedStart([new Date("2026-12-01")], now)).toEqual(now);
    expect(stackedStart([new Date("2026-12-30"), new Date("2026-12-25")], now)).toEqual(new Date("2026-12-30"));
  });
});

describe("leaderboard", () => {
  it("ranks by qualified referrals, earliest first on ties, top 10 only", () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({
      userId: `u${i}`,
      count: i % 4,
      lastAt: new Date(Date.UTC(2026, 11, 1 + i)),
    }));
    const ranked = rankLeaders(rows);
    expect(ranked.every((r) => r.count > 0)).toBe(true);
    expect(ranked.length).toBe(9); // 3 users have 0 and are never listed
    expect(ranked[0]).toMatchObject({ rank: 1, userId: "u3", count: 3 });
    expect(ranked[1]).toMatchObject({ rank: 2, userId: "u7" });
    expect(rankLeaders(rows, 2).length).toBe(2);
  });

  it("uses UTC months", () => {
    expect(monthKey(new Date("2026-12-31T23:59:59Z"))).toBe("2026-12");
    expect(previousMonth("2027-01")).toBe("2026-12");
    const r = monthRange("2026-02");
    expect(r.start.toISOString()).toBe("2026-02-01T00:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-03-01T00:00:00.000Z");
  });
});

describe("privacy and duplicates", () => {
  it("shows first name and last initial only", () => {
    expect(displayName("jane mary doe")).toBe("Jane D.");
    expect(displayName("Prince")).toBe("Prince");
    expect(displayName("  ")).toBe("Member");
  });

  it("spots the same mailbox behind different addresses", () => {
    expect(canonicalEmail("J.Ane.Doe+promo@GoogleMail.com")).toBe("janedoe@gmail.com");
    expect(canonicalEmail("jane+x@example.com")).toBe("jane@example.com");
    expect(canonicalEmail("j.ane@example.com")).toBe("j.ane@example.com");
  });

  it("accepts only well-formed codes", () => {
    expect(isReferralCodeFormat("ABCD2345")).toBe(true);
    expect(isReferralCodeFormat("ABCD1234")).toBe(false); // no 1 or 0 in the alphabet
    expect(isReferralCodeFormat("abcd2345")).toBe(false);
  });
});
