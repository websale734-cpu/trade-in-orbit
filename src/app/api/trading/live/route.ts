import { after } from "next/server";
import { apiUser, liveState } from "@/server/sim/live";
import { runEngine } from "@/server/sim/processor";

/**
 * GET /api/trading/live?focus=EURUSD
 * The trading terminal's poll (every few seconds): platform bid/ask for the
 * market watch, the customer's simulated account metrics, open positions and
 * pending orders. After responding, it gives the background engine a chance
 * to run (at most one run every few seconds across all customers).
 */
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(request: Request) {
  const auth = await apiUser("live", 120);
  if ("error" in auth) return auth.error;
  const focus = new URL(request.url).searchParams.get("focus");
  const state = await liveState(auth.user.id, focus && /^[A-Z0-9]{2,12}$/.test(focus) ? focus : null);
  after(() => runEngine().catch((err) => console.error("[sim-engine] run failed:", err)));
  return Response.json(state, { headers: { "Cache-Control": "private, no-store" } });
}
