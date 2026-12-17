"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/server/db";
import { assertPermission, audit, ForbiddenError } from "@/server/admin/rbac";
import { getSettings, saveSetting } from "@/server/settings";
import { setTierOverride, tierSettings, tierStatus } from "@/server/tiers";
import { clearLeaderCache, disqualify } from "@/server/leaderboard";
import { decisionEmail, sendEmail } from "@/server/notify/email";
import { notify } from "@/server/notify/notifications";
import { PLATINUM, TIER_COUNT } from "@/lib/tiers";
import type { FormState } from "@/components/ui/form";

/**
 * Admin -> Referrals & tiers. Every action checks referrals.manage (Admin and
 * Super admin) on the server and is written to the append-only audit log with
 * the administrator, time, previous and new value and the reason. None of
 * these actions creates, edits or moves any deposit, balance or transaction.
 */

class InputError extends Error {}

function failure(err: unknown): FormState {
  if (err instanceof ForbiddenError) return { error: "You don't have permission to do that." };
  if (err instanceof InputError || (err instanceof Error && /^(Choose|Give|That month|Tiers apply)/.test(err.message)))
    return { error: err.message };
  console.error("[admin/referrals]", err);
  return { error: "Something went wrong. Nothing was changed." };
}

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
function int(fd: FormData, k: string, label: string, min = 0, max = 100): number {
  const raw = str(fd, k).replace(/[,\s$%]/g, "");
  const n = Number(raw);
  if (raw === "" || !Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max)
    throw new InputError(`${label}: enter a whole number from ${min.toLocaleString()} to ${max.toLocaleString()}.`);
  return n;
}
function reasonOf(fd: FormData, k = "reason"): string {
  const r = str(fd, k);
  if (r.length < 5) throw new InputError("Give a reason (at least 5 characters).");
  if (r.length > 500) throw new InputError("Keep the reason under 500 characters.");
  return r;
}

function refreshAll() {
  revalidatePath("/admin/referrals", "layout");
  revalidatePath("/rewards", "layout");
  revalidatePath("/dashboard");
}

/** Save one tier's name, threshold, discounts, texts and terms. */
export async function saveTier(_p: FormState | undefined, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPermission("referrals.manage");
    const level = int(fd, "level", "Tier", 0, TIER_COUNT - 1);
    const current = (await getSettings()).tiers;
    const before = current.levels[level];
    const next = {
      name: str(fd, "name"),
      minDepositsUsd: level === 0 ? 0 : int(fd, "minDepositsUsd", "Deposit threshold", 1, 1_000_000_000),
      feeDiscountPct: int(fd, "feeDiscountPct", "Fee discount"),
      referralWelcomePct: int(fd, "referralWelcomePct", "Friend's welcome discount"),
      referralRewardPct: int(fd, "referralRewardPct", "Referrer's reward discount"),
      withdrawalReview: str(fd, "withdrawalReview"),
      support: str(fd, "support"),
      summary: str(fd, "summary"),
      benefits: str(fd, "benefits")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean),
      terms: String(fd.get("terms") ?? "").replace(/\r\n/g, "\n").trim(),
    };
    const levels = current.levels.map((l, i) => (i === level ? next : l));
    const err = await saveSetting("tiers", { ...current, levels }, admin.id);
    if (err) return { error: err.replace(/^levels\.(\d)\./, (_, i) => `Tier ${Number(i) + 1}: `) };
    await audit(admin, "tiers.settings", { type: "tier", id: String(level) }, {
      level,
      previous: before,
      new: next,
      summary: `${before.name} tier settings updated`,
    });
    refreshAll();
    return { message: `${next.name} saved. Changes apply within 15 seconds.` };
  } catch (err) {
    return failure(err);
  }
}

/** Referral program switch and durations, leaderboard switch and prizes. */
export async function saveProgram(_p: FormState | undefined, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPermission("referrals.manage");
    const current = (await getSettings()).tiers;
    const prizes: { pct: number; days: number }[] = [];
    for (let rank = 1; rank <= 10; rank++) {
      const pct = str(fd, `prizePct${rank}`);
      const days = str(fd, `prizeDays${rank}`);
      if (!pct && !days) break;
      prizes.push({
        pct: int(fd, `prizePct${rank}`, `Prize #${rank} discount`, 1, 100),
        days: int(fd, `prizeDays${rank}`, `Prize #${rank} days`, 1, 366),
      });
    }
    const next = {
      ...current,
      referral: {
        enabled: fd.get("referralEnabled") === "on",
        welcomeDays: int(fd, "welcomeDays", "Welcome bonus days", 1, 366),
        rewardDays: int(fd, "rewardDays", "Referrer reward days", 1, 366),
      },
      leaderboard: { enabled: fd.get("leaderboardEnabled") === "on", prizes },
    };
    const err = await saveSetting("tiers", next, admin.id);
    if (err) return { error: err };
    await audit(admin, "tiers.program", { type: "setting", id: "tiers" }, {
      previous: { referral: current.referral, leaderboard: current.leaderboard },
      new: { referral: next.referral, leaderboard: next.leaderboard },
      summary: "Referral program and leaderboard settings updated",
    });
    clearLeaderCache();
    refreshAll();
    return { message: "Saved. Changes apply within 15 seconds." };
  } catch (err) {
    return failure(err);
  }
}

/** Manual tier override on a customer (or back to automatic), with a required reason. */
export async function overrideTier(_p: FormState | undefined, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPermission("referrals.manage");
    const userId = str(fd, "userId");
    const raw = str(fd, "level");
    const level = raw === "auto" ? null : int(fd, "level", "Tier", 0, TIER_COUNT - 1);
    const reason = reasonOf(fd);
    const r = await setTierOverride({ actorId: admin.id, userId, level, reason });
    await audit(admin, "tiers.override", { type: "user", id: userId }, {
      userId,
      adminName: admin.name,
      previous: r.names[r.before],
      new: level === null ? `Automatic (${r.names[r.after]})` : r.names[r.after],
      reason,
      summary: level === null ? "Tier override removed" : `Tier set to ${r.names[r.after]}`,
    });
    revalidatePath(`/admin/users/${userId}`);
    refreshAll();
    return {
      message:
        level === null
          ? `Override removed: the tier now follows approved deposits (${r.names[r.after]}).`
          : `Tier set to ${r.names[r.after]}.`,
    };
  } catch (err) {
    return failure(err);
  }
}

/** Show or hide the customer's REAL join date / referral count on their public profile. */
export async function setProfileVisibility(_p: FormState | undefined, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPermission("referrals.manage");
    const userId = str(fd, "userId");
    const before = await db.user.findUnique({
      where: { id: userId },
      select: { role: true, profileShowJoinDate: true, profileShowReferralCount: true },
    });
    if (!before || before.role !== "USER") throw new InputError("Profiles apply to customer accounts only.");
    const next = {
      profileShowJoinDate: fd.get("showJoinDate") === "on",
      profileShowReferralCount: fd.get("showReferralCount") === "on",
    };
    await db.user.update({ where: { id: userId }, data: next });
    await audit(admin, "referrals.profile_visibility", { type: "user", id: userId }, {
      userId,
      previous: { joinDate: before.profileShowJoinDate, referralCount: before.profileShowReferralCount },
      new: { joinDate: next.profileShowJoinDate, referralCount: next.profileShowReferralCount },
      summary: `Profile: join date ${next.profileShowJoinDate ? "shown" : "hidden"}, referral count ${next.profileShowReferralCount ? "shown" : "hidden"}`,
    });
    revalidatePath(`/admin/users/${userId}`);
    return { message: "Profile visibility saved." };
  } catch (err) {
    return failure(err);
  }
}

/** Approve or decline a membership request; the customer is emailed the decision. */
export async function decideTierRequest(_p: FormState | undefined, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPermission("referrals.manage");
    const id = str(fd, "requestId");
    const decision = str(fd, "decision") === "approve" ? "APPROVED" : "DECLINED";
    const note = str(fd, "note");
    if (decision === "APPROVED" && note.length < 5)
      throw new InputError("Add a note explaining the approval (at least 5 characters).");
    if (note.length > 1000) throw new InputError("Keep the note under 1,000 characters.");
    const req = await db.tierRequest.findUnique({ where: { id } });
    if (!req) throw new InputError("That request no longer exists.");
    const claimed = await db.tierRequest.updateMany({
      where: { id, status: "PENDING" },
      data: { status: decision, decisionNote: note || null, decidedById: admin.id, decidedAt: new Date() },
    });
    if (claimed.count !== 1) return { error: "This request was already decided." };

    const cfg = await tierSettings();
    const tierName = cfg.levels[req.requestedLevel]?.name ?? cfg.levels[PLATINUM].name;
    let change: { before: number; after: number; names: string[] } | null = null;
    if (decision === "APPROVED") {
      const status = await tierStatus(req.userId, cfg);
      if (status.level < req.requestedLevel)
        change = await setTierOverride({
          actorId: admin.id,
          userId: req.userId,
          level: req.requestedLevel,
          reason: `${tierName} request approved: ${note}`,
          source: "REQUEST_APPROVED",
        });
    }
    await audit(admin, "tiers.request_decision", { type: "user", id: req.userId }, {
      userId: req.userId,
      requestId: id,
      decision,
      note,
      previous: change ? change.names[change.before] : null,
      new: change ? change.names[change.after] : null,
      summary: `${tierName} request ${decision === "APPROVED" ? "approved" : "declined"}`,
    });

    const approved = decision === "APPROVED";
    const body = approved
      ? `Your request for ${tierName} membership was approved. Your new benefits apply now.`
      : `Your request for ${tierName} membership wasn't approved this time.${note ? ` Note from our team: ${note}` : ""}`;
    await Promise.all([
      sendEmail(
        decisionEmail(req.email, {
          subject: approved ? `Your ${tierName} membership is approved` : `Your ${tierName} membership request`,
          body,
          details: [
            ["Request", `${tierName} membership`],
            ["Status", approved ? "Approved" : "Declined"],
            ...(note ? ([["Note", note]] as [string, string][]) : []),
          ],
          linkPath: "/rewards/tiers",
          linkLabel: "See your tier and benefits",
        }),
      ),
      notify(req.userId, {
        type: "ACCOUNT",
        title: approved ? `${tierName} membership approved` : `${tierName} request declined`,
        body,
        link: "/rewards/tiers",
      }),
    ]).catch((err) => console.error("[tier-request] notify failed:", err));
    revalidatePath(`/admin/users/${req.userId}`);
    refreshAll();
    return { message: approved ? `Approved. ${tierName} applies now and the customer was emailed.` : "Declined. The customer was emailed." };
  } catch (err) {
    return failure(err);
  }
}

/** Remove a customer from one month's leaderboard (suspicious activity), with a logged reason. */
export async function disqualifyLeader(_p: FormState | undefined, fd: FormData): Promise<FormState> {
  try {
    const admin = await assertPermission("referrals.manage");
    const userId = str(fd, "userId");
    const month = str(fd, "month");
    const reason = reasonOf(fd);
    await disqualify({ actorId: admin.id, userId, month, reason });
    await audit(admin, "leaderboard.disqualify", { type: "user", id: userId }, {
      userId,
      month,
      reason,
      summary: `Disqualified from the ${month} leaderboard`,
    });
    refreshAll();
    return { message: "Disqualified for that month. The ranking updates now." };
  } catch (err) {
    if (err instanceof Error && /Unique constraint|P2002/.test(err.message))
      return { error: "Already disqualified for that month." };
    return failure(err);
  }
}
