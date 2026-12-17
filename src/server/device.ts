import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { db } from "./db";
import { hmac, randomToken } from "./crypto";

/**
 * Browser recognition for spotting self-referrals and duplicate accounts.
 *
 * Each browser gets a random first-party cookie the first time it signs up or
 * logs in. Only a keyed hash of it is stored (user_devices), so the database
 * never holds the cookie value itself. No fingerprinting or third parties.
 */
export const DEVICE_COOKIE = "orb_did";
const TWO_YEARS = 2 * 365 * 86_400;

/**
 * Hash of this browser's device cookie, creating the cookie when missing.
 * Only call from Server Actions or Route Handlers (it may set a cookie).
 * Memoised per request, so a cookie created here is reused by later calls.
 */
export const currentDeviceHash = cache(async (): Promise<string> => {
  const jar = await cookies();
  let token = jar.get(DEVICE_COOKIE)?.value;
  if (!token || !/^[A-Za-z0-9_-]{20,64}$/.test(token)) {
    token = randomToken(24);
    jar.set(DEVICE_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: TWO_YEARS,
    });
  }
  return hmac("device", token);
});

/** Remember that this customer used this browser. Never throws. */
export async function recordDevice(userId: string, deviceHash?: string): Promise<void> {
  try {
    const hash = deviceHash ?? (await currentDeviceHash());
    await db.userDevice.upsert({
      where: { userId_deviceHash: { userId, deviceHash: hash } },
      update: { lastSeenAt: new Date() },
      create: { userId, deviceHash: hash },
    });
  } catch (err) {
    console.error("[device] record failed:", err);
  }
}
