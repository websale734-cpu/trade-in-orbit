import { timingSafeEqual } from "node:crypto";
import { matchOpenOrders } from "@/server/trading";
import { processScheduledWithdrawals } from "@/server/withdrawals";
import { checkPriceAlerts, processRecurringBuys } from "@/server/automation";
import { sendMonthlyStatementNotices } from "@/server/statements";
import { runEngine } from "@/server/sim/processor";
import { finalizeDueMonth } from "@/server/leaderboard";
import { fillDepositUsdValues } from "@/server/tiers";

/**
 * GET /api/cron/process
 * Background jobs, safe to run concurrently or retry (every job claims its
 * work atomically):
 *   - fill limit orders whose price has been reached
 *   - release scheduled withdrawals into review
 *   - trigger price alerts
 *   - execute due recurring buys
 *   - on the 1st of the month, notify customers that last month's statement is ready
 *   - close last month's referral leaderboard and grant its prizes (once)
 *   - value approved deposits that predate account tiers (USD at approval time)
 *   - run the simulated trading engine (stop loss, take profit, expiry, pending
 *     orders, stop out, trading alerts); terminals also trigger it while open
 * Call every minute from a scheduler with `Authorization: Bearer $CRON_SECRET`.
 */
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  if (!secret || given.length !== secret.length || !timingSafeEqual(Buffer.from(given), Buffer.from(secret)))
    return new Response("Unauthorized", { status: 401 });

  const run = async <T,>(name: string, fn: () => Promise<T>) => {
    try {
      return await fn();
    } catch (err) {
      console.error(`[cron] ${name} failed:`, err);
      return { error: true };
    }
  };
  const [ordersFilled, withdrawalsReleased, alertsTriggered, recurring, statements, simEngine, leaderboard, depositValues] = await Promise.all([
    run("orders", matchOpenOrders),
    run("withdrawals", processScheduledWithdrawals),
    run("alerts", checkPriceAlerts),
    run("recurring", processRecurringBuys),
    run("statements", sendMonthlyStatementNotices),
    run("sim-engine", () => runEngine({ force: true })),
    run("leaderboard", finalizeDueMonth),
    run("deposit-usd", () => fillDepositUsdValues()),
  ]);
  return Response.json({
    ok: true,
    ordersFilled,
    withdrawalsReleased,
    alertsTriggered,
    recurring,
    statements,
    simEngine,
    leaderboard,
    depositValues,
    at: new Date().toISOString(),
  });
}
