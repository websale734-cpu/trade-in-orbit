import "server-only";
import { db } from "../db";

/**
 * Economic calendar for the trading terminal: this week's scheduled releases
 * (central banks, inflation, jobs...) from the Forex Factory weekly export.
 * Third-party input: every field is validated and reduced to plain strings.
 * Cached for an hour in market_cache (the feed asks clients not to poll it often).
 */
const URL_THIS_WEEK = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const KEY = "cal:thisweek";
const TTL_MS = 60 * 60_000;

export type CalendarEvent = {
  title: string;
  currency: string;
  at: string;
  impact: "High" | "Medium" | "Low" | "Holiday";
  forecast: string;
  previous: string;
};

const IMPACTS = new Set(["High", "Medium", "Low", "Holiday"]);
const clean = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "";

function parse(body: unknown): CalendarEvent[] {
  if (!Array.isArray(body)) return [];
  const out: CalendarEvent[] = [];
  for (const e of body.slice(0, 500)) {
    if (typeof e !== "object" || e === null) continue;
    const r = e as Record<string, unknown>;
    const at = new Date(typeof r.date === "string" ? r.date : "");
    const impact = clean(r.impact, 10);
    const title = clean(r.title, 120);
    if (!title || Number.isNaN(at.getTime()) || !IMPACTS.has(impact)) continue;
    out.push({
      title,
      currency: clean(r.country, 5).toUpperCase(),
      at: at.toISOString(),
      impact: impact as CalendarEvent["impact"],
      forecast: clean(r.forecast, 20),
      previous: clean(r.previous, 20),
    });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

export async function economicCalendar(): Promise<{
  events: CalendarEvent[];
  fetchedAt: string | null;
  error: string | null;
}> {
  const cached = await db.marketCache.findUnique({ where: { key: KEY } });
  if (cached && Date.now() - cached.fetchedAt.getTime() < TTL_MS)
    return { events: cached.data as CalendarEvent[], fetchedAt: cached.fetchedAt.toISOString(), error: null };
  try {
    const res = await fetch(URL_THIS_WEEK, {
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
      headers: { "User-Agent": "TradeInOrbitCalendar/1.0", Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`Calendar HTTP ${res.status}`);
    const events = parse(await res.json());
    if (events.length === 0) throw new Error("Calendar returned no events");
    await db.marketCache.upsert({
      where: { key: KEY },
      create: { key: KEY, data: events, fetchedAt: new Date() },
      update: { data: events, fetchedAt: new Date(), error: null },
    });
    return { events, fetchedAt: new Date().toISOString(), error: null };
  } catch (err) {
    const error = err instanceof Error ? err.message : "Calendar unavailable";
    if (cached) return { events: cached.data as CalendarEvent[], fetchedAt: cached.fetchedAt.toISOString(), error };
    return { events: [], fetchedAt: null, error };
  }
}
