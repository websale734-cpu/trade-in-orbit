import "server-only";
import { db } from "./db";
import { getSettings, type Settings } from "./settings";
import { getLivePrice } from "@/lib/market/price";
import { trackedCoins } from "@/config/coins";
import { notify } from "./notify/notifications";
import { sendEmail, tierUpEmail } from "./notify/email";
import {
  bestDiscount,
  TIER_SLUGS,
  tierBenefitLines,
  tierForDeposits,
  tierProgress,
  type DiscountSource,
} from "@/lib/tiers";
import { Prisma, type TierChangeSource, type User } from "@/generated/prisma/client";

/**
 * Account tiers (Bronze, Silver, Gold, Platinum).
 *
 * A customer's tier comes from their total APPROVED real deposits: crypto
 * deposits they submitted and staff approved (deposits.status = COMPLETED,
 * not sandbox), each valued in USD on the day it was approved. Simulated
 * money, demo balances, admin credits and bonuses never count. Staff can set a
 * manual override (with a reason). A tier change never creates, edits or moves
 * any deposit, balance or transaction: it only changes fee discounts and
 * service priority.
 */

export type TierSettings = Settings["tiers"];

export async function tierSettings(): Promise<TierSettings> {
  return (await getSettings()).tiers;
}

const STABLE = new Set(["USD", "USDT", "USDC"]);
const BINANCE = process.env.BINANCE_REST_URL ?? "https://data-api.binance.vision";

/** USD price of a coin at a past time (1-minute close from Binance), or null if unknown. */
async function priceAt(assetCode: string, at: Date): Promise<Prisma.Decimal | null> {
  if (STABLE.has(assetCode)) return new Prisma.Decimal(1);
  const symbol = trackedCoins.find((c) => c.symbol === assetCode)?.binanceSymbol;
  if (!symbol) return null;
  try {
    const url = `${BINANCE}/api/v3/klines?symbol=${symbol}&interval=1m&startTime=${at.getTime() - 60_000}&limit=1`;
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(5_000) });
    if (!res.ok) return null;
    const rows = (await res.json()) as [number, string, string, string, string][];
    return rows[0] ? new Prisma.Decimal(rows[0][4]) : null;
  } catch {
    return null;
  }
}

/** USD value of a deposit being approved now. Null when no price is available (filled in later). */
export async function depositUsdNow(assetCode: string, amount: Prisma.Decimal): Promise<Prisma.Decimal | null> {
  if (STABLE.has(assetCode)) return amount.toDecimalPlaces(2);
  const price = await getLivePrice(assetCode).catch(() => null);
  return price ? amount.mul(price).toDecimalPlaces(2) : null;
}

/**
 * Total approved real deposits in USD. Deposits approved before tiers existed
 * get their USD value from the price at their approval time, stored once.
 */
export async function realDepositsUsd(userId: string): Promise<number> {
  const rows = await db.deposit.findMany({
    where: { userId, status: "COMPLETED", sandbox: false },
    select: { id: true, assetCode: true, amount: true, usdValue: true, completedAt: true, createdAt: true },
  });
  let total = 0;
  for (const d of rows) {
    let usd = d.usdValue;
    if (usd === null) {
      const price = await priceAt(d.assetCode, d.completedAt ?? d.createdAt);
      if (price) {
        usd = d.amount.mul(price).toDecimalPlaces(2);
        await db.deposit.update({ where: { id: d.id }, data: { usdValue: usd } }).catch(() => {});
      }
    }
    if (usd !== null) total += Number(usd);
  }
  return total;
}

type TierUser = Pick<User, "id" | "tierOverride" | "tierOverrideReason" | "tierCelebrated" | "tierEmailed">;

export type TierStatus = Awaited<ReturnType<typeof tierStatus>>;

/** Everything the pages need about a customer's tier. */
export async function tierStatus(userOrId: string | TierUser, settings?: TierSettings) {
  const [user, cfg] = await Promise.all([
    typeof userOrId === "string"
      ? db.user.findUniqueOrThrow({
          where: { id: userOrId },
          select: { id: true, tierOverride: true, tierOverrideReason: true, tierCelebrated: true, tierEmailed: true },
        })
      : Promise.resolve(userOrId),
    settings ? Promise.resolve(settings) : tierSettings(),
  ]);
  const depositsUsd = await realDepositsUsd(user.id);
  const computedLevel = tierForDeposits(cfg.levels, depositsUsd);
  const level = user.tierOverride ?? computedLevel;
  const progress = tierProgress(cfg.levels, depositsUsd, level);
  return {
    userId: user.id,
    level,
    slug: TIER_SLUGS[level],
    tier: cfg.levels[level],
    computedLevel,
    override: user.tierOverride,
    overrideReason: user.tierOverrideReason,
    depositsUsd,
    next: progress.next === null ? null : { level: progress.next, ...cfg.levels[progress.next] },
    remainingUsd: progress.remainingUsd,
    progressPct: progress.pct,
    celebrated: user.tierCelebrated,
    emailed: user.tierEmailed,
    levels: cfg.levels,
    referral: cfg.referral,
  };
}

/** Tier level only (cheaper wording for badges). */
export async function tierLevel(userId: string): Promise<number> {
  return (await tierStatus(userId)).level;
}

/** Active fee-discount bonuses (referral welcome, referral reward, leaderboard prize). */
export function activeGrants(userId: string, now = new Date()) {
  return db.feeDiscountGrant.findMany({
    where: { userId, startsAt: { lte: now }, endsAt: { gt: now } },
    orderBy: { endsAt: "asc" },
  });
}

/** The single best trading-fee discount for this customer right now (never stacked). */
export async function feeDiscount(userId: string): Promise<DiscountSource> {
  const [status, grants] = await Promise.all([tierStatus(userId), activeGrants(userId)]);
  return bestDiscount(status.tier, grants);
}

async function lastRecordedLevel(userId: string): Promise<number> {
  const last = await db.tierChange.findFirst({ where: { userId }, orderBy: { createdAt: "desc" } });
  return last?.toLevel ?? 0;
}

/** Email + bell for reaching a higher tier ("You're now Gold"). Sent once per level. */
async function announceTier(userId: string, level: number, cfg: TierSettings) {
  const claimed = await db.user.updateMany({
    where: { id: userId, tierEmailed: { lt: level } },
    data: { tierEmailed: level },
  });
  if (claimed.count !== 1) return;
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
  const tier = cfg.levels[level];
  const benefits = tierBenefitLines(tier, cfg.referral);
  const link = `/rewards/tiers/${TIER_SLUGS[level]}`;
  await Promise.all([
    notify(userId, {
      type: "ACCOUNT",
      title: `You're now ${tier.name}`,
      body: `Here's what you unlocked: ${benefits.slice(0, 3).join("; ")}.`,
      link,
    }),
    sendEmail(tierUpEmail(user.email, { tierName: tier.name, benefits, linkPath: link })),
  ]).catch((err) => console.error("[tiers] announce failed:", err));
}

/**
 * Re-check a customer's tier after something that can change it (an approved
 * deposit, new thresholds). Records an automatic upgrade once and congratulates
 * the customer. Safe to call repeatedly.
 */
export async function checkTierUpgrade(userId: string): Promise<number> {
  const cfg = await tierSettings();
  const status = await tierStatus(userId, cfg);
  const from = await lastRecordedLevel(userId);
  if (status.level > from && status.override === null) {
    await db.tierChange.create({
      data: {
        userId,
        fromLevel: from,
        toLevel: status.level,
        source: "AUTO",
        reason: `Approved deposits reached ${cfg.levels[status.level].minDepositsUsd.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })}`,
      },
    });
  }
  if (status.level > status.emailed) await announceTier(userId, status.level, cfg);
  return status.level;
}

/**
 * Staff set (or clear, with level null) a manual tier override. The reason is
 * required and recorded in the tier history; the caller writes the audit log.
 */
export async function setTierOverride(input: {
  actorId: string;
  userId: string;
  level: number | null;
  reason: string;
  source?: Extract<TierChangeSource, "OVERRIDE" | "OVERRIDE_CLEARED" | "REQUEST_APPROVED">;
}) {
  if (input.level !== null && (!Number.isInteger(input.level) || input.level < 0 || input.level >= TIER_SLUGS.length))
    throw new Error("Choose a valid tier.");
  const reason = input.reason.trim();
  if (reason.length < 5) throw new Error("Give a reason (at least 5 characters).");
  const target = await db.user.findUnique({ where: { id: input.userId }, select: { role: true } });
  if (!target || target.role !== "USER") throw new Error("Tiers apply to customer accounts only.");

  const cfg = await tierSettings();
  const before = await tierStatus(input.userId, cfg);
  await db.user.update({
    where: { id: input.userId },
    data: { tierOverride: input.level, tierOverrideReason: input.level === null ? null : reason },
  });
  const after = await tierStatus(input.userId, cfg);
  await db.tierChange.create({
    data: {
      userId: input.userId,
      fromLevel: before.level,
      toLevel: after.level,
      source: input.source ?? (input.level === null ? "OVERRIDE_CLEARED" : "OVERRIDE"),
      reason,
      actorId: input.actorId,
    },
  });
  if (after.level > after.emailed) await announceTier(input.userId, after.level, cfg);
  return { before: before.level, after: after.level, names: cfg.levels.map((l) => l.name) };
}

/** The customer closed the "You're now …" pop-up for this level. */
export async function markTierCelebrated(userId: string, level: number) {
  await db.user.updateMany({ where: { id: userId, tierCelebrated: { lt: level } }, data: { tierCelebrated: level } });
}

/**
 * Tier level for many customers at once (badges in queues and lists). Uses the
 * stored USD values; older deposits are valued by fillDepositUsdValues().
 */
export async function tierLevels(userIds: string[], cfg?: TierSettings): Promise<Map<string, number>> {
  const settings = cfg ?? (await tierSettings());
  const ids = [...new Set(userIds)];
  const [users, sums] = await Promise.all([
    db.user.findMany({ where: { id: { in: ids } }, select: { id: true, tierOverride: true } }),
    db.deposit.groupBy({
      by: ["userId"],
      where: { userId: { in: ids }, status: "COMPLETED", sandbox: false },
      _sum: { usdValue: true },
    }),
  ]);
  const total = new Map(sums.map((r) => [r.userId, Number(r._sum.usdValue ?? 0)]));
  return new Map(users.map((u) => [u.id, u.tierOverride ?? tierForDeposits(settings.levels, total.get(u.id) ?? 0)]));
}

/** Value approved deposits that don't have a USD value yet (cron; a few per run). */
export async function fillDepositUsdValues(limit = 25): Promise<number> {
  const rows = await db.deposit.findMany({
    where: { status: "COMPLETED", sandbox: false, usdValue: null },
    select: { id: true, assetCode: true, amount: true, completedAt: true, createdAt: true },
    take: limit,
  });
  let filled = 0;
  for (const d of rows) {
    const price = await priceAt(d.assetCode, d.completedAt ?? d.createdAt);
    if (!price) continue;
    await db.deposit.update({ where: { id: d.id }, data: { usdValue: d.amount.mul(price).toDecimalPlaces(2) } });
    filled++;
  }
  return filled;
}
