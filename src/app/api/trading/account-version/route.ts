import { accountVersion, apiUser } from "@/server/sim/live";

/**
 * GET /api/trading/account-version
 * Polled by the customer's Account & Statements page (every few seconds while
 * it is visible). Returns a fingerprint of the account's records; the page
 * re-renders when it changes. Read-only and cheap.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await apiUser("account-version", 60);
  if ("error" in auth) return auth.error;
  return Response.json(await accountVersion(auth.user.id), { headers: { "Cache-Control": "private, no-store" } });
}
