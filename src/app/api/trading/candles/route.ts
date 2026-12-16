import { apiUser } from "@/server/sim/live";
import { allInstruments, feedOf } from "@/server/sim/core";
import { getBars, isCandleTimeframe } from "@/server/market-data";

/**
 * GET /api/trading/candles?symbol=EURUSD&tf=15m
 * Chart history from the instrument's market-data provider (provider prices,
 * before the platform spread), oldest first. Only configured instruments and
 * timeframes are accepted, so this can't be used as an open proxy.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await apiUser("candles", 60);
  if ("error" in auth) return auth.error;
  const sp = new URL(request.url).searchParams;
  const symbol = sp.get("symbol") ?? "";
  const tf = sp.get("tf") ?? "";
  const instrument = (await allInstruments()).find((i) => i.symbol === symbol && i.enabled);
  if (!instrument || !isCandleTimeframe(tf)) return Response.json({ error: "Bad request" }, { status: 400 });
  const r = await getBars(feedOf(instrument), tf);
  return Response.json(
    { symbol, tf, source: instrument.provider, bars: r.bars, fetchedAt: r.fetchedAt, error: r.error },
    { headers: { "Cache-Control": "private, max-age=5" } },
  );
}
