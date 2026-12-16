import { getSession } from "@/server/auth/session";
import { can, isStaff } from "@/server/admin/rbac";
import { db } from "@/server/db";
import { fileResponse } from "@/server/downloads";
import { closedTradesBetween, statement, statementCsv } from "@/server/sim/reports";

/**
 * GET /api/admin/trading-accounts/statement?user=ID&from=2026-12-01&to=2026-12-31
 * The customer's simulated-account statement for a date range, exactly as the
 * customer downloads it (same generator, same ledger records). Admins only.
 */
export const dynamic = "force-dynamic";

const ID = /^[a-z0-9]{10,40}$/i;
const day = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00Z`) : null);

export async function GET(request: Request) {
  const session = await getSession();
  if (!session || !isStaff(session.user) || !session.user.totpEnabledAt || !can(session.user, "trading.manage"))
    return new Response("Not allowed.", { status: 403 });
  const sp = new URL(request.url).searchParams;
  const userId = sp.get("user") ?? "";
  const from = day(sp.get("from"));
  const toDay = day(sp.get("to"));
  if (
    !ID.test(userId) ||
    !from ||
    !toDay ||
    Number.isNaN(from.getTime()) ||
    Number.isNaN(toDay.getTime()) ||
    toDay < from
  )
    return new Response("Choose a customer and a valid date range.", { status: 400 });
  const to = new Date(toDay.getTime() + 86_400_000);
  if (to.getTime() - from.getTime() > 366 * 86_400_000)
    return new Response("The range can be at most one year.", { status: 400 });
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, role: true, tradingAccount: { select: { accountId: true } } },
  });
  if (!user || user.role !== "USER") return new Response("Customer not found.", { status: 404 });
  const st = user.tradingAccount
    ? await statement(user.tradingAccount.accountId, from, to)
    : await statement("none", from, to);
  const trades = await closedTradesBetween(user.id, from, to);
  return fileResponse(
    statementCsv(user.name, from, to, st, trades),
    `simulated-trading-statement-${user.id}-${sp.get("from")}-to-${sp.get("to")}.csv`,
    "text/csv; charset=utf-8",
  );
}
