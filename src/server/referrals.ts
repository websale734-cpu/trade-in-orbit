import "server-only";
import { db } from "./db";
import { notify } from "./notify/notifications";
import { tierSettings, tierStatus } from "./tiers";
import { canonicalEmail, displayName, isReferralCodeFormat, stackedStart } from "@/lib/tiers";
import type { Prisma } from "@/generated/prisma/client";

/**
 * Referral program.
 *
 * - Every customer has one referral code (users.referral_code) and link (/r/CODE).
 * - A new customer can enter one code at sign-up (optional). It can't be their
 *   own and can't be changed afterwards (database trigger).
 * - With a valid code the new customer gets a welcome trading-fee discount.
 * - The referral QUALIFIES once the new customer is verified (KYC approved) and
 *   a first real deposit has been approved. Then the referrer earns a fee
 *   discount, and the referral counts for the monthly leaderboard.
 * - A referral that looks like the referrer's own second account (same
 *   browser, mailbox, phone or withdrawal wallet) is BLOCKED: no bonus, no
 *   leaderboard count, flagged in admin. The sign-up itself is allowed.
 *
 * Bonuses are fee discounts recorded in fee_discount_grants (append-only) and
 * the audit log. Nothing here moves money.
 */

type Tx = Prisma.TransactionClient;
const DAY = 86_400_000;

/** Audit-log row for an automatic event (no staff member involved). */
function systemAudit(action: string, target: { type: string; id: string }, details: Prisma.InputJsonValue, tx?: Tx) {
  return (tx ?? db).adminAuditLog.create({
    data: { actorId: null, action, targetType: target.type, targetId: target.id, details },
  });
}

export type CodeLookup = { referrerId: string; displayName: string; tierName: string; level: number };

/** The referrer behind a code (active customers only), or null. */
export async function lookupReferralCode(raw: string): Promise<CodeLookup | null> {
  const code = raw.trim().toUpperCase();
  if (!isReferralCodeFormat(code)) return null;
  const user = await db.user.findUnique({
    where: { referralCode: code },
    select: {
      id: true,
      name: true,
      role: true,
      status: true,
      tierOverride: true,
      tierOverrideReason: true,
      tierCelebrated: true,
      tierEmailed: true,
    },
  });
  if (!user || user.role !== "USER" || user.status !== "ACTIVE") return null;
  const status = await tierStatus(user);
  return { referrerId: user.id, displayName: displayName(user.name), tierName: status.tier.name, level: status.level };
}

/**
 * Why two accounts look like the same person, or null. Checks shared browsers,
 * the same mailbox (ignoring +tags and Gmail dots), phone, and a shared
 * withdrawal wallet address. Crypto deposits go to the platform's shared
 * wallets, so they can't identify a sender.
 */
export async function duplicateSignal(a: string, b: string, extraDeviceOfB?: string): Promise<string | null> {
  const [ua, ub, devA, devB] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: a }, select: { email: true, phone: true } }),
    db.user.findUniqueOrThrow({ where: { id: b }, select: { email: true, phone: true } }),
    db.userDevice.findMany({ where: { userId: a }, select: { deviceHash: true } }),
    db.userDevice.findMany({ where: { userId: b }, select: { deviceHash: true } }),
  ]);
  const devicesA = new Set(devA.map((d) => d.deviceHash));
  const devicesB = [...devB.map((d) => d.deviceHash), ...(extraDeviceOfB ? [extraDeviceOfB] : [])];
  if (devicesB.some((d) => devicesA.has(d))) return "Same browser or device as the referrer";
  if (canonicalEmail(ua.email) === canonicalEmail(ub.email)) return "Same email inbox as the referrer";
  if (ua.phone && ub.phone && ua.phone === ub.phone) return "Same phone number as the referrer";
  const shared = await db.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM withdrawals x JOIN withdrawals y
      ON lower(x.destination->>'address') = lower(y.destination->>'address')
    WHERE x.user_id = ${a} AND y.user_id = ${b} AND coalesce(x.destination->>'address', '') <> ''`;
  if ((shared[0]?.n ?? 0) > 0) return "Same withdrawal wallet as the referrer";
  return null;
}

/**
 * Link a new customer to the code they entered at sign-up. Returns what
 * happened (for the sign-up flow); an invalid code is simply ignored here
 * because the form already validated it.
 */
export async function attachReferral(input: { userId: string; code: string; deviceHash?: string }) {
  const cfg = await tierSettings();
  if (!cfg.referral.enabled) return { status: "disabled" as const };
  const ref = await lookupReferralCode(input.code);
  if (!ref || ref.referrerId === input.userId) return { status: "invalid" as const };
  const existing = await db.referral.findUnique({ where: { refereeId: input.userId } });
  if (existing) return { status: "already" as const };

  const blocked = await duplicateSignal(ref.referrerId, input.userId, input.deviceHash);
  const welcomePct = cfg.levels[ref.level].referralWelcomePct;
  const now = new Date();

  const result = await db.$transaction(async (tx) => {
    const referral = await tx.referral.create({
      data: {
        referrerId: ref.referrerId,
        refereeId: input.userId,
        code: input.code.trim().toUpperCase(),
        status: blocked ? "BLOCKED" : "PENDING",
        blockedReason: blocked,
      },
    });
    await tx.user.update({ where: { id: input.userId }, data: { referredById: ref.referrerId } });
    let grantId: string | null = null;
    if (!blocked && welcomePct > 0) {
      const grant = await tx.feeDiscountGrant.create({
        data: {
          userId: input.userId,
          kind: "REFERRAL_WELCOME",
          pct: welcomePct,
          startsAt: now,
          endsAt: new Date(now.getTime() + cfg.referral.welcomeDays * DAY),
          description: `Welcome bonus: ${welcomePct}% off trading fees`,
          referralId: referral.id,
          idempotencyKey: `welcome:${referral.id}`,
        },
      });
      grantId = grant.id;
    }
    await systemAudit(
      blocked ? "referral.blocked" : "referral.signup",
      { type: "user", id: input.userId },
      {
        userId: input.userId,
        referrerId: ref.referrerId,
        code: referral.code,
        ...(blocked
          ? { reason: blocked, summary: `Referral blocked: ${blocked}` }
          : {
              grantId,
              summary: welcomePct > 0 ? `Welcome bonus ${welcomePct}% off fees for ${cfg.referral.welcomeDays} days` : "Referral recorded",
            }),
      },
      tx,
    );
    return { referral, grantId };
  });

  if (!blocked && result.grantId)
    await notify(input.userId, {
      type: "ACCOUNT",
      title: "Welcome bonus",
      body: `You joined with ${ref.displayName}'s code: ${welcomePct}% off trading fees for your first ${cfg.referral.welcomeDays} days.`,
      link: "/rewards",
    }).catch(() => {});
  return { status: blocked ? ("blocked" as const) : ("ok" as const), reason: blocked };
}

/**
 * Bring a referral up to date after the referred customer is verified or a
 * deposit is approved. When both conditions are met for the first time, it
 * qualifies and the referrer earns their discount (once). Safe to call repeatedly.
 */
export async function syncReferral(refereeId: string): Promise<"none" | "pending" | "qualified" | "blocked"> {
  const r = await db.referral.findUnique({ where: { refereeId } });
  if (!r) return "none";
  if (r.status !== "PENDING") return r.status === "QUALIFIED" ? "qualified" : "blocked";

  const user = await db.user.findUniqueOrThrow({ where: { id: refereeId }, select: { kycStatus: true } });
  let kycApprovedAt = r.kycApprovedAt;
  if (!kycApprovedAt && user.kycStatus === "APPROVED") {
    const sub = await db.kycSubmission.findFirst({
      where: { userId: refereeId, status: "APPROVED" },
      orderBy: { reviewedAt: "desc" },
      select: { reviewedAt: true },
    });
    kycApprovedAt = sub?.reviewedAt ?? new Date();
  }
  let firstDepositAt = r.firstDepositAt;
  if (!firstDepositAt) {
    const d = await db.deposit.findFirst({
      where: { userId: refereeId, status: "COMPLETED", sandbox: false },
      orderBy: { completedAt: "asc" },
      select: { completedAt: true, createdAt: true },
    });
    firstDepositAt = d ? (d.completedAt ?? d.createdAt) : null;
  }
  if (kycApprovedAt !== r.kycApprovedAt || firstDepositAt !== r.firstDepositAt)
    await db.referral.update({ where: { id: r.id }, data: { kycApprovedAt, firstDepositAt } });
  if (!kycApprovedAt || !firstDepositAt) return "pending";

  // Last check before anything is granted (wallet addresses may be known by now).
  const blocked = await duplicateSignal(r.referrerId, refereeId);
  if (blocked) {
    const { count } = await db.referral.updateMany({
      where: { id: r.id, status: "PENDING" },
      data: { status: "BLOCKED", blockedReason: blocked },
    });
    if (count === 1)
      await systemAudit(
        "referral.blocked",
        { type: "user", id: refereeId },
        { userId: refereeId, referrerId: r.referrerId, reason: blocked, summary: `Referral blocked: ${blocked}` },
      );
    return "blocked";
  }

  const qualifiedAt = new Date(Math.max(kycApprovedAt.getTime(), firstDepositAt.getTime()));
  const cfg = await tierSettings();
  const referrerTier = await tierStatus(r.referrerId, cfg);
  const pct = referrerTier.tier.referralRewardPct;
  const granted = await db.$transaction(async (tx) => {
    const { count } = await tx.referral.updateMany({
      where: { id: r.id, status: "PENDING" },
      data: { status: "QUALIFIED", qualifiedAt },
    });
    if (count !== 1) return null;
    let grantId: string | null = null;
    let endsAt: Date | null = null;
    if (pct > 0) {
      const earlier = await tx.feeDiscountGrant.findMany({
        where: { userId: r.referrerId, kind: "REFERRAL_REWARD" },
        select: { endsAt: true },
      });
      // Each qualified friend adds its own window, starting when the previous one ends.
      const startsAt = stackedStart(earlier.map((g) => g.endsAt));
      endsAt = new Date(startsAt.getTime() + cfg.referral.rewardDays * DAY);
      const grant = await tx.feeDiscountGrant.create({
        data: {
          userId: r.referrerId,
          kind: "REFERRAL_REWARD",
          pct,
          startsAt,
          endsAt,
          description: `Referral reward: ${pct}% off trading fees`,
          referralId: r.id,
          idempotencyKey: `reward:${r.id}`,
        },
      });
      grantId = grant.id;
    }
    await systemAudit(
      "referral.qualified",
      { type: "user", id: r.referrerId },
      {
        userId: r.referrerId,
        refereeId,
        grantId,
        summary:
          pct > 0
            ? `Referral qualified: ${pct}% off fees for ${cfg.referral.rewardDays} days`
            : "Referral qualified (no reward configured)",
      },
      tx,
    );
    return { grantId, endsAt };
  });
  if (granted?.grantId) {
    const referee = await db.user.findUnique({ where: { id: refereeId }, select: { name: true } });
    await notify(r.referrerId, {
      type: "ACCOUNT",
      title: "Referral reward earned",
      body: `${displayName(referee?.name ?? "")} is verified and made a first deposit: you get ${pct}% off trading fees for ${cfg.referral.rewardDays} days.`,
      link: "/rewards/referrals",
    }).catch(() => {});
  }
  return "qualified";
}

const STATUS_LABEL = {
  PENDING: "Pending",
  QUALIFIED: "Qualified",
  BLOCKED: "Not eligible",
} as const;

/** The customer's own referrals (names shortened; no balances or private details). */
export async function myReferrals(userId: string) {
  const rows = await db.referral.findMany({
    where: { referrerId: userId },
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { referee: { select: { name: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    name: displayName(r.referee.name),
    joinedAt: r.createdAt.toISOString(),
    status: r.status,
    statusLabel: STATUS_LABEL[r.status],
    step:
      r.status === "QUALIFIED"
        ? "Verified and deposited"
        : r.status === "BLOCKED"
          ? "Doesn't qualify (duplicate account check)"
          : !r.kycApprovedAt
            ? "Waiting for identity verification"
            : "Waiting for a first deposit",
    qualifiedAt: r.qualifiedAt?.toISOString() ?? null,
  }));
}

/**
 * The referrer's public profile, for the customer they referred only:
 * display name and tier badge, plus the REAL join date and referral count
 * if staff switched those on. Nothing else.
 */
export async function referrerProfile(viewerId: string) {
  const r = await db.referral.findUnique({
    where: { refereeId: viewerId },
    include: {
      referrer: {
        select: {
          id: true,
          name: true,
          createdAt: true,
          profileShowJoinDate: true,
          profileShowReferralCount: true,
          tierOverride: true,
          tierOverrideReason: true,
          tierCelebrated: true,
          tierEmailed: true,
        },
      },
    },
  });
  if (!r) return null;
  const u = r.referrer;
  const [tier, count] = await Promise.all([
    tierStatus(u),
    u.profileShowReferralCount ? db.referral.count({ where: { referrerId: u.id, status: "QUALIFIED" } }) : null,
  ]);
  return {
    displayName: displayName(u.name),
    level: tier.level,
    tierName: tier.tier.name,
    joinedAt: u.profileShowJoinDate ? u.createdAt.toISOString() : null,
    referralCount: count,
  };
}

/** Admin referral report: funnel, top referrers with sign-ups per code, blocked referrals. */
export async function referralReport() {
  const [funnel] = await db.$queryRaw<
    { total: number; verified: number; deposited: number; qualified: number; blocked: number }[]
  >`SELECT count(*)::int AS total,
      count(kyc_approved_at)::int AS verified,
      count(first_deposit_at)::int AS deposited,
      count(*) FILTER (WHERE status = 'QUALIFIED')::int AS qualified,
      count(*) FILTER (WHERE status = 'BLOCKED')::int AS blocked
    FROM referrals`;
  const top = await db.$queryRaw<
    {
      user_id: string;
      name: string;
      email: string;
      code: string | null;
      total: number;
      verified: number;
      deposited: number;
      qualified: number;
      blocked: number;
      clicks: number;
    }[]
  >`SELECT u.id AS user_id, u.name, u.email, u.referral_code AS code,
      count(r.*)::int AS total,
      count(r.kyc_approved_at)::int AS verified,
      count(r.first_deposit_at)::int AS deposited,
      count(*) FILTER (WHERE r.status = 'QUALIFIED')::int AS qualified,
      count(*) FILTER (WHERE r.status = 'BLOCKED')::int AS blocked,
      (SELECT count(*)::int FROM referral_clicks c WHERE c.code = u.referral_code) AS clicks
    FROM referrals r JOIN users u ON u.id = r.referrer_id
    GROUP BY u.id
    ORDER BY qualified DESC, total DESC, u.created_at ASC
    LIMIT 50`;
  const blocked = await db.referral.findMany({
    where: { status: "BLOCKED" },
    orderBy: { createdAt: "desc" },
    take: 25,
    include: {
      referrer: { select: { id: true, name: true, email: true } },
      referee: { select: { id: true, name: true, email: true } },
    },
  });
  return { funnel: funnel ?? { total: 0, verified: 0, deposited: 0, qualified: 0, blocked: 0 }, top, blocked };
}
