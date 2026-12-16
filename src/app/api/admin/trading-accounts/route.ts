import { getSession } from "@/server/auth/session";
import { can, isStaff } from "@/server/admin/rbac";
import { demoMetricsFor } from "@/server/sim/manager";
import { totals } from "@/server/sim/reports";

/**
 * Live figures for Admin -> Trading accounts (polled every few seconds).
 *   ?users=id1,id2,...   metrics for a page of customers
 *   ?user=id             metrics + open positions + trading totals for one customer
 * Admins only (trading.manage, 2FA on). Read-only: changes go through Server Actions.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const ID = /^[a-z0-9]{10,40}$/i;

export async function GET(req: Request) {
  const session = await getSession();
  if (!session || !isStaff(session.user) || !session.user.totpEnabledAt || !can(session.user, "trading.manage"))
    return Response.json({ error: "Not allowed." }, { status: 403 });
  const url = new URL(req.url);
  const one = url.searchParams.get("user");
  const many = (url.searchParams.get("users") ?? "").split(",").filter(Boolean);
  const ids = one ? [one] : many;
  if (ids.length === 0 || ids.length > 100 || !ids.every((i) => ID.test(i)))
    return Response.json({ error: "Invalid request." }, { status: 400 });
  try {
    const [data, tot] = await Promise.all([demoMetricsFor(ids, { withPositions: !!one }), one ? totals(one) : null]);
    return Response.json(tot && one ? { ...data, totals: { [one]: tot } } : data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[api/admin/trading-accounts]", err);
    return Response.json({ error: "Figures unavailable right now." }, { status: 503 });
  }
}
