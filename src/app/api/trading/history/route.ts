import { apiUser } from "@/server/sim/live";
import { closedTrades, dealHistory, orderHistory } from "@/server/sim/reports";
import { db } from "@/server/db";

/**
 * GET /api/trading/history?kind=closed|deals|orders|alerts&page=1
 * The customer's own simulated trading history (never anyone else's).
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await apiUser("history", 60);
  if ("error" in auth) return auth.error;
  const sp = new URL(request.url).searchParams;
  const page = Math.max(1, Math.min(10_000, Number.parseInt(sp.get("page") ?? "1") || 1));
  const userId = auth.user.id;
  switch (sp.get("kind")) {
    case "closed":
      return Response.json(await closedTrades(userId, { page }));
    case "deals":
      return Response.json(await dealHistory(userId, { page }));
    case "orders":
      return Response.json({ rows: await orderHistory(userId) });
    case "alerts": {
      const alerts = await db.tradingAlert.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { instrument: { select: { digits: true } } },
      });
      return Response.json({
        rows: alerts.map((a) => ({
          id: a.id,
          symbol: a.symbol,
          digits: a.instrument.digits,
          direction: a.direction,
          price: Number(a.price),
          status: a.status,
          triggeredAt: a.triggeredAt?.toISOString() ?? null,
          triggeredPrice: a.triggeredPrice ? Number(a.triggeredPrice) : null,
          createdAt: a.createdAt.toISOString(),
        })),
      });
    }
    default:
      return Response.json({ error: "Bad request" }, { status: 400 });
  }
}
