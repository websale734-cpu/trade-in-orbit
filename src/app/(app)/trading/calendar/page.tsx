import type { Metadata } from "next";
import { CalendarDays, Newspaper } from "lucide-react";
import { requireUser } from "@/server/auth/dal";
import { economicCalendar } from "@/server/sim/calendar";
import { getMarketHeadlines } from "@/server/news";
import { EmptyState, Panel } from "@/components/app/ui";
import { LocalTime } from "@/components/ui/local-time";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Economic calendar & news" };

const IMPACT_CLASS = {
  High: "bg-down/15 text-down",
  Medium: "bg-warn/15 text-warn",
  Low: "bg-surface-strong text-muted",
  Holiday: "bg-surface-strong text-subtle",
} as const;

export default async function TradingCalendarPage({ searchParams }: PageProps<"/trading/calendar">) {
  await requireUser("/trading/calendar");
  const sp = await searchParams;
  const impact = sp.impact === "high" ? "high" : "all";
  const [cal, news] = await Promise.all([economicCalendar(), getMarketHeadlines(14)]);
  const events = cal.events.filter((e) => impact === "all" || e.impact === "High");
  // Group by UTC day.
  const days = new Map<string, typeof events>();
  for (const e of events) {
    const k = e.at.slice(0, 10);
    days.set(k, [...(days.get(k) ?? []), e]);
  }

  return (
    <div className="grid gap-4 sm:gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <Panel
        title={
          <span className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-accent" /> Economic calendar
          </span>
        }
        description={`This week's scheduled releases. Source: Forex Factory.${cal.error && cal.events.length ? " Showing the last saved copy." : ""}`}
        action={
          <div className="inline-flex rounded-full border border-line bg-surface p-1 text-xs font-semibold">
            <a
              href="/trading/calendar"
              aria-current={impact === "all" ? "page" : undefined}
              className={cn("rounded-full px-3 py-1.5", impact === "all" ? "bg-surface-strong" : "text-muted")}
            >
              All
            </a>
            <a
              href="/trading/calendar?impact=high"
              aria-current={impact === "high" ? "page" : undefined}
              className={cn("rounded-full px-3 py-1.5", impact === "high" ? "bg-surface-strong" : "text-muted")}
            >
              High impact
            </a>
          </div>
        }
      >
        {events.length === 0 ? (
          <EmptyState
            icon={<CalendarDays className="h-5 w-5" />}
            title={cal.error ? "The calendar is temporarily unavailable" : "No events"}
            body={cal.error ? "Please try again later." : undefined}
          />
        ) : (
          <div className="space-y-6" data-testid="calendar">
            {[...days.entries()].map(([day, list]) => (
              <section key={day}>
                <h3 className="mb-2 text-sm font-semibold text-muted">
                  {new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                    timeZone: "UTC",
                  })}
                </h3>
                <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
                  {list.map((e, i) => (
                    <li
                      key={`${e.at}-${i}`}
                      className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 px-4 py-3 text-sm sm:grid-cols-[7rem_3.5rem_minmax(0,1fr)_auto]"
                    >
                      <span className="text-xs text-muted sm:text-sm">
                        <LocalTime date={e.at} />
                      </span>
                      <span className="font-semibold">{e.currency}</span>
                      <span className="col-span-2 min-w-0 sm:col-span-1">
                        <span className="block">{e.title}</span>
                        {(e.forecast || e.previous) && (
                          <span className="block text-xs text-muted">
                            {e.forecast && `Forecast ${e.forecast}`}
                            {e.forecast && e.previous && " · "}
                            {e.previous && `Previous ${e.previous}`}
                          </span>
                        )}
                      </span>
                      <span
                        className={cn(
                          "col-span-2 justify-self-start rounded-full px-2 py-0.5 text-xs font-semibold sm:col-span-1 sm:justify-self-end",
                          IMPACT_CLASS[e.impact],
                        )}
                      >
                        {e.impact}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </Panel>

      <Panel
        title={
          <span className="flex items-center gap-2">
            <Newspaper className="h-4 w-4 text-accent" /> Market news
          </span>
        }
        description="Forex, commodities and stock-market headlines from third-party publishers. Not investment advice."
      >
        {news.length === 0 ? (
          <EmptyState icon={<Newspaper className="h-5 w-5" />} title="News is temporarily unavailable" />
        ) : (
          <ul className="space-y-3" data-testid="market-news">
            {news.map((h) => (
              <li key={h.url}>
                <a
                  href={h.url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="group block rounded-2xl border border-line bg-surface p-4 transition-colors hover:border-line-strong hover:bg-surface-strong"
                >
                  <span className="line-clamp-2 text-sm font-medium group-hover:text-accent">{h.title}</span>
                  <span className="mt-2 block text-xs text-muted">
                    {h.source} · <LocalTime date={h.publishedAt} />
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
