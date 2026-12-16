import { FlaskConical } from "lucide-react";
import { PageHeader, PageStack } from "@/components/app/ui";
import { TradingNav } from "@/components/trading/trading-nav";
import { requireUser } from "@/server/auth/dal";
import { allInstruments } from "@/server/sim/core";
import { marketsPhrase } from "@/lib/sim/calc";

/** Simulated trading section: shared header, "simulated" disclosure and sub-navigation. */
export default async function TradingLayout({ children }: LayoutProps<"/trading">) {
  await requireUser("/trading");
  // Name only the markets actually offered (e.g. crypto only until other data feeds are switched on).
  const markets = marketsPhrase((await allInstruments()).filter((i) => i.enabled).map((i) => i.category));
  return (
    <PageStack>
      <PageHeader
        title="Trading terminal"
        badge={
          <span className="inline-flex items-center gap-1.5 rounded-full bg-warn/15 px-3 py-1 text-xs font-bold tracking-wider text-warn">
            <FlaskConical className="h-3.5 w-3.5" />
            SIMULATED
          </span>
        }
        subtitle={`Practise trading ${markets} at real market prices with simulated money. Nothing here is real money and it can't be withdrawn.`}
      />
      <TradingNav />
      {children}
    </PageStack>
  );
}
