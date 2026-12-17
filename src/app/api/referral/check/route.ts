import { lookupReferralCode } from "@/server/referrals";
import { tierSettings } from "@/server/tiers";
import { getRequestInfo } from "@/server/request-info";
import { rateLimit } from "@/server/rate-limit";

/**
 * GET /api/referral/check?code=ABCD2345
 * Live check for the sign-up form: is this referral code valid, and whose is
 * it? Returns only the referrer's display name ("Jane D.") and tier name.
 * Rate-limited per network so codes can't be enumerated.
 */
export async function GET(request: Request) {
  const code = (new URL(request.url).searchParams.get("code") ?? "").trim().toUpperCase().slice(0, 16);
  const ip = (await getRequestInfo()).ip ?? "unknown";
  const rl = await rateLimit(`ref-check:${ip}`, 40, 600);
  if (!rl.ok) return Response.json({ valid: false, error: "Too many checks. Try again shortly." }, { status: 429 });
  if (!(await tierSettings()).referral.enabled)
    return Response.json({ valid: false, error: "Referral codes aren't being accepted right now." });
  const ref = await lookupReferralCode(code);
  if (!ref) return Response.json({ valid: false });
  return Response.json(
    { valid: true, name: ref.displayName, tier: ref.tierName, level: ref.level },
    { headers: { "Cache-Control": "no-store" } },
  );
}
