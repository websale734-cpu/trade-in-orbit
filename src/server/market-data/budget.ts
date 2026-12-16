import "server-only";
import { db } from "../db";

/**
 * Shared API-credit budget for metered providers (Twelve Data), stored in the
 * rate_limits table so every server instance draws from the same allowance.
 */
async function grant(key: string, want: number, limit: number, windowSeconds: number): Promise<number> {
  if (want <= 0) return 0;
  // Reset an expired window, then take as many credits as are left (atomically).
  await db.$executeRaw`
    INSERT INTO rate_limits (key, count, expires_at)
    VALUES (${key}, 0, now() + make_interval(secs => ${windowSeconds}))
    ON CONFLICT (key) DO UPDATE SET
      count      = CASE WHEN rate_limits.expires_at <= now() THEN 0 ELSE rate_limits.count END,
      expires_at = CASE WHEN rate_limits.expires_at <= now() THEN EXCLUDED.expires_at ELSE rate_limits.expires_at END`;
  const rows = await db.$queryRaw<{ granted: number }[]>`
    WITH old AS (SELECT count FROM rate_limits WHERE key = ${key} FOR UPDATE)
    UPDATE rate_limits r SET count = r.count + LEAST(${want}::int, GREATEST(${limit}::int - r.count, 0))
    FROM old WHERE r.key = ${key}
    RETURNING (r.count - old.count)::int AS granted`;
  return rows[0]?.granted ?? 0;
}

export function twelveDataLimits() {
  const num = (v: string | undefined, d: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : d;
  };
  return {
    perMinute: num(process.env.TWELVEDATA_CREDITS_PER_MIN, 8),
    perDay: num(process.env.TWELVEDATA_CREDITS_PER_DAY, 800),
  };
}

/** Take up to `want` Twelve Data credits; returns how many may be spent now. */
export async function takeTwelveDataCredits(want: number): Promise<number> {
  const { perMinute, perDay } = twelveDataLimits();
  const minute = await grant("md:twelvedata:minute", want, perMinute, 60);
  if (minute === 0) return 0;
  return grant("md:twelvedata:day", minute, perDay, 86_400);
}

/** One server instance per symbol refreshes at a time (avoids spending credits twice). */
export async function claimRefresh(key: string, seconds: number): Promise<boolean> {
  const rows = await db.$queryRaw<{ ok: boolean }[]>`
    INSERT INTO rate_limits (key, count, expires_at)
    VALUES (${`md:claim:${key}`}, 1, now() + make_interval(secs => ${seconds}))
    ON CONFLICT (key) DO UPDATE SET count = 1, expires_at = EXCLUDED.expires_at
    WHERE rate_limits.expires_at <= now()
    RETURNING true AS ok`;
  return rows.length > 0;
}

export async function twelveDataUsage() {
  const rows = await db.rateLimit.findMany({
    where: { key: { in: ["md:twelvedata:minute", "md:twelvedata:day"] } },
  });
  const now = Date.now();
  const used = (key: string) => {
    const r = rows.find((x) => x.key === key);
    return r && r.expiresAt.getTime() > now ? r.count : 0;
  };
  return { minute: used("md:twelvedata:minute"), day: used("md:twelvedata:day"), ...twelveDataLimits() };
}
