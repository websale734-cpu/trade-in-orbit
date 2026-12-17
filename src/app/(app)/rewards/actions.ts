"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/server/db";
import { requireUser } from "@/server/auth/dal";
import { formatRetry, rateLimit } from "@/server/rate-limit";
import { sendEmail, tierRequestEmail } from "@/server/notify/email";
import { markTierCelebrated, tierStatus } from "@/server/tiers";
import { clearLeaderCache } from "@/server/leaderboard";
import { siteConfig } from "@/config/site";
import { PLATINUM } from "@/lib/tiers";
import type { FormState } from "@/components/ui/form";

/** Show or hide me on the monthly referral leaderboard. */
export async function setLeaderboardOptOut(_prev: FormState | undefined, fd: FormData): Promise<FormState> {
  const { user } = await requireUser("/rewards/referrals");
  const optOut = fd.get("optOut") === "on";
  await db.user.update({ where: { id: user.id }, data: { leaderboardOptOut: optOut } });
  clearLeaderCache();
  revalidatePath("/rewards", "layout");
  revalidatePath("/dashboard");
  return {
    message: optOut
      ? "You're hidden from the leaderboard and won't be ranked or win prizes."
      : "You're on the leaderboard: qualified referrals this month count towards the ranking.",
  };
}

/** The "You're now …" pop-up was closed: don't show it again for this tier. */
export async function dismissTierCelebration(level: number): Promise<void> {
  const { user } = await requireUser("/dashboard");
  if (!Number.isInteger(level) || level < 0 || level > PLATINUM) return;
  // Only up to the tier the customer actually has.
  const status = await tierStatus(user.id);
  await markTierCelebrated(user.id, Math.min(level, status.level));
}

const requestSchema = z.object({
  message: z
    .string()
    .trim()
    .min(10, "Tell us a little about your request (at least 10 characters).")
    .max(3000, "Keep your message under 3,000 characters."),
});

/**
 * "Request Platinum membership": name, account ID and email come from the
 * signed-in account (not the form), plus the customer's message. Sent to the
 * support inbox and the admin Tier requests list.
 */
export async function requestPlatinum(_prev: FormState | undefined, fd: FormData): Promise<FormState> {
  const { user } = await requireUser("/rewards/tiers/request");
  const values = { message: String(fd.get("message") ?? "") };
  const parsed = requestSchema.safeParse(values);
  if (!parsed.success) return { fieldErrors: { message: parsed.error.issues[0].message }, values };

  const status = await tierStatus(user.id);
  const platinumName = status.levels[PLATINUM].name;
  if (status.level >= PLATINUM) return { error: `You're already ${platinumName}.`, values };
  if (await db.tierRequest.findFirst({ where: { userId: user.id, status: "PENDING" } }))
    return { error: "You already have a request waiting for review. We'll email you when it's decided.", values };
  const rl = await rateLimit(`tier-request:${user.id}`, 3, 86_400);
  if (!rl.ok) return { error: `Too many requests. Try again in ${formatRetry(rl.retryAfterSeconds)}.`, values };

  const req = await db.tierRequest.create({
    data: {
      userId: user.id,
      requestedLevel: PLATINUM,
      name: user.name,
      email: user.email,
      message: parsed.data.message,
    },
  });
  await sendEmail(
    tierRequestEmail(siteConfig.contactInbox, {
      tierName: platinumName,
      name: user.name,
      email: user.email,
      accountId: user.id,
      message: parsed.data.message,
      currentTier: status.tier.name,
      adminPath: `/admin/referrals/requests#${req.id}`,
    }),
  ).catch((err) => console.error("[tier-request] email failed:", err));
  revalidatePath("/rewards", "layout");
  return { message: "sent" };
}
