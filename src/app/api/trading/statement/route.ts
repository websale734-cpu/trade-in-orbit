import { downloadUser, fileResponse } from "@/server/downloads";
import { ensureTradingAccount } from "@/server/sim/core";
import { closedTradesBetween, statement, statementCsv } from "@/server/sim/reports";

/**
 * GET /api/trading/statement?from=2026-12-01&to=2026-12-31
 * CSV statement of the customer's SIMULATED trading account for a date range
 * (UTC days, inclusive), with opening/closing balance, every balance movement
 * and every closed trade.
 */
export const dynamic = "force-dynamic";

const day = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00Z`) : null);

export async function GET(request: Request) {
  const auth = await downloadUser();
  if ("error" in auth) return auth.error;
  const sp = new URL(request.url).searchParams;
  const from = day(sp.get("from"));
  const toDay = day(sp.get("to"));
  if (!from || !toDay || Number.isNaN(from.getTime()) || Number.isNaN(toDay.getTime()) || toDay < from)
    return new Response("Choose a valid date range.", { status: 400 });
  const to = new Date(toDay.getTime() + 86_400_000);
  if (to.getTime() - from.getTime() > 366 * 86_400_000)
    return new Response("The range can be at most one year.", { status: 400 });
  const ta = await ensureTradingAccount(auth.user.id);
  const [st, trades] = await Promise.all([
    statement(ta.accountId, from, to),
    closedTradesBetween(auth.user.id, from, to),
  ]);
  const csv = statementCsv(auth.user.name, from, to, st, trades);
  return fileResponse(
    csv,
    `simulated-trading-statement-${sp.get("from")}-to-${sp.get("to")}.csv`,
    "text/csv; charset=utf-8",
  );
}
