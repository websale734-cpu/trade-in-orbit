import "server-only";
import { randomBytes } from "node:crypto";
import { db } from "./db";
import { hmac } from "./crypto";

/**
 * Referral codes and links. The referral program itself (sign-up codes, fee
 * discounts, qualification) lives in ./referrals.ts, tiers in ./tiers.ts.
 *
 * The earlier cash referral bonus (USDT paid from the REWARDS account) has been
 * replaced by trading-fee discounts; bonuses already paid stay in the ledger
 * and in referral_rewards as history.
 */
/** Cookie that carries a referral code from /r/CODE to sign-up (30 days). */
export const REFERRAL_COOKIE = "orb_ref";
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export async function ensureReferralCode(userId: string): Promise<string> {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { referralCode: true } });
  if (user.referralCode) return user.referralCode;
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = [...randomBytes(8)].map((b) => ALPHABET[b % ALPHABET.length]).join("");
    try {
      await db.user.update({ where: { id: userId }, data: { referralCode: code } });
      return code;
    } catch {
      /* collision: try another */
    }
  }
  throw new Error("Could not allocate a referral code");
}

export function isReferralCode(code: string): boolean {
  return /^[A-Z2-9]{8}$/.test(code);
}

/** Count a click on a referral link. The IP is stored only as a keyed hash. */
export async function recordReferralClick(code: string, ip: string | null) {
  await db.referralClick.create({ data: { code, ipHash: ip ? hmac("ref-click", ip) : null } });
}
