import "server-only";
import { db } from "./db";
import { notify } from "./notify/notifications";
import { tierLevels, tierSettings } from "./tiers";
import { displayName, monthKey, monthLabel, monthRange, previousMonth, rankLeaders } from "@/lib/tiers";

/**
 * Monthly referral leaderboard.
 *
 * Ranks customers by the number of their referrals that QUALIFIED during the
 * month (verified + first real deposit approved), from the referrals table
 * only: there is no way to edit a ranking by hand. Customers who opted out,
 * staff, suspended accounts and anyone disqualified for the month are left out.
 * Empty places are shown as an invitation, never as made-up names.
 *
 * After a month ends it is finalised once (leaderboard_months, append-only):
 * the winners are recorded and receive their prize, a trading-fee discount.
 */

/** First month of the program; earlier months are never finalised or paid. */
export const LEADERBOARD_START = "2026-12";
const SIZE = 10;
const DAY = 86_400_000;

export type Leader = { rank: number; userId: string; name: string; level: number; count: number };

async function computeLeaders(month: string): Promise<Leader[]> {
  const { start, end } = monthRange(month);
  const rows = await db.$queryRaw<{ user_id: string; n: number; last_at: Date; name: string }[]>`
    SELECT r.referrer_id AS user_id, count(*)::int AS n, max(r.qualified_at) AS last_at, u.name
    FROM referrals r
    JOIN users u ON u.id = r.referrer_id
    WHERE r.status = 'QUALIFIED' AND r.qualified_at >= ${start} AND r.qualified_at < ${end}
      AND u.role = 'USER' AND u.status = 'ACTIVE' AND u.leaderboard_opt_out = false
      AND NOT EXISTS (SELECT 1 FROM leaderboard_disqualifications q WHERE q.month = ${month} AND q.user_id = r.referrer_id)
    GROUP BY r.referrer_id, u.name`;
  const ranked = rankLeaders(
    rows.map((r) => ({ userId: r.user_id, count: r.n, lastAt: new Date(r.last_at) })),
    SIZE,
  );
  const names = new Map(rows.map((r) => [r.user_id, r.name]));
  const levels = await tierLevels(ranked.map((r) => r.userId));
  return ranked.map((r) => ({
    rank: r.rank,
    userId: r.userId,
    name: displayName(names.get(r.userId) ?? ""),
    level: levels.get(r.userId) ?? 0,
    count: r.count,
  }));
}

let cache: { month: string; at: number; leaders: Leader[] } | null = null;

/** This month's top 10 (cached for 30 seconds). */
export async function currentLeaders(): Promise<{ month: string; leaders: Leader[] }> {
  const month = monthKey(new Date());
  if (cache && cache.month === month && Date.now() - cache.at < 30_000) return { month, leaders: cache.leaders };
  const leaders = await computeLeaders(month);
  cache = { month, at: Date.now(), leaders };
  return { month, leaders };
}

export function clearLeaderCache() {
  cache = null;
}

/** Live standings for any month (admin). */
export function leadersFor(month: string) {
  return computeLeaders(month);
}

/**
 * Finalise last month once: record the top 10 and grant the prizes. Runs from
 * the cron job and whenever the leaderboard is viewed; a second run is a no-op.
 */
export async function finalizeDueMonth(now = new Date()): Promise<string | null> {
  const month = previousMonth(monthKey(now));
  if (month < LEADERBOARD_START) return null;
  return finalizeMonth(month, now);
}

/** Close one finished month (exported for tests). Returns the month, or null if already closed. */
export async function finalizeMonth(month: string, now = new Date()): Promise<string | null> {
  if (monthRange(month).end > now) throw new Error("That month hasn't ended yet.");
  if (await db.leaderboardMonth.findUnique({ where: { month } })) return null;
  const cfg = await tierSettings();
  const leaders = await computeLeaders(month);
  const prizes = cfg.leaderboard.enabled ? cfg.leaderboard.prizes : [];
  const label = monthLabel(month);

  let created = false;
  try {
    await db.$transaction(async (tx) => {
      await tx.leaderboardMonth.create({ data: { month } });
      for (const l of leaders) {
        const prize = prizes[l.rank - 1];
        let grantId: string | null = null;
        if (prize && prize.pct > 0) {
          const g = await tx.feeDiscountGrant.create({
            data: {
              userId: l.userId,
              kind: "LEADERBOARD_PRIZE",
              pct: prize.pct,
              startsAt: now,
              endsAt: new Date(now.getTime() + prize.days * DAY),
              description: `Leaderboard prize (#${l.rank}, ${label}): ${prize.pct === 100 ? "no trading fees" : `${prize.pct}% off trading fees`}`,
              month,
              rank: l.rank,
              idempotencyKey: `leaderboard:${month}:${l.rank}`,
            },
          });
          grantId = g.id;
        }
        await tx.leaderboardWinner.create({
          data: {
            month,
            rank: l.rank,
            userId: l.userId,
            referrals: l.count,
            prizePct: prize?.pct ?? null,
            prizeDays: prize?.days ?? null,
            grantId,
          },
        });
      }
      await tx.adminAuditLog.create({
        data: {
          actorId: null,
          action: "leaderboard.finalize",
          targetType: "leaderboard",
          targetId: month,
          details: {
            month,
            winners: leaders.map((l) => ({ rank: l.rank, userId: l.userId, referrals: l.count })),
            summary: `${label} leaderboard closed with ${leaders.length} ranked member(s)`,
          },
        },
      });
    });
    created = true;
  } catch (err) {
    if (!(err instanceof Error && /Unique constraint|P2002/.test(err.message)))
      console.error("[leaderboard] finalize failed:", err);
    return null; // another run finalised it first (or a failure, retried next run)
  }
  if (created)
    for (const l of leaders) {
      const prize = prizes[l.rank - 1];
      if (!prize || prize.pct <= 0) continue;
      await notify(l.userId, {
        type: "ACCOUNT",
        title: `You placed #${l.rank} on the ${label} leaderboard`,
        body: `Your prize: ${prize.pct === 100 ? "no trading fees" : `${prize.pct}% off trading fees`} for ${prize.days} days. Thanks for inviting friends!`,
        link: "/rewards/leaderboard",
      }).catch(() => {});
    }
  return month;
}

/** Finished months with their winners, newest first (admin). */
export async function pastWinners(take = 12) {
  const months = await db.leaderboardMonth.findMany({
    orderBy: { month: "desc" },
    take,
    include: {
      winners: { orderBy: { rank: "asc" }, include: { user: { select: { id: true, name: true, email: true } } } },
    },
  });
  return months.map((m) => ({ ...m, label: monthLabel(m.month) }));
}

/** Remove a customer from one month's leaderboard. Logged with the reason. */
export async function disqualify(input: { actorId: string; userId: string; month: string; reason: string }) {
  if (!/^\d{4}-\d{2}$/.test(input.month)) throw new Error("Choose a month.");
  if (await db.leaderboardMonth.findUnique({ where: { month: input.month } }))
    throw new Error("That month is already closed and its prizes granted.");
  const reason = input.reason.trim();
  if (reason.length < 5) throw new Error("Give a reason (at least 5 characters).");
  await db.leaderboardDisqualification.create({
    data: { month: input.month, userId: input.userId, reason, actorId: input.actorId },
  });
  clearLeaderCache();
}

export function disqualifications(month: string) {
  return db.leaderboardDisqualification.findMany({
    where: { month },
    orderBy: { createdAt: "desc" },
    include: { user: { select: { id: true, name: true, email: true } } },
  });
}

export function prizeText(p: { pct: number; days: number } | undefined): string | null {
  if (!p || p.pct <= 0) return null;
  return p.pct === 100 ? `No trading fees for ${p.days} days` : `${p.pct}% off trading fees for ${p.days} days`;
}

/**
 * This month's leaderboard ready for the banner and the page: names, tier
 * names, prizes. Also closes last month if that hasn't happened yet.
 */
export async function leaderboardView() {
  await finalizeDueMonth().catch((err) => console.error("[leaderboard] finalize failed:", err));
  const [{ month, leaders }, cfg] = await Promise.all([currentLeaders(), tierSettings()]);
  return {
    month,
    label: monthLabel(month),
    enabled: cfg.leaderboard.enabled,
    leaders: leaders.map((l) => ({ ...l, tierName: cfg.levels[l.level]?.name ?? "" })),
    prizes: cfg.leaderboard.prizes.map((p, i) => ({ rank: i + 1, ...p, text: prizeText(p) })),
  };
}
