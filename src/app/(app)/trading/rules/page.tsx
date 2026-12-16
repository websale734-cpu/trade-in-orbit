import type { Metadata } from "next";
import { requireUser } from "@/server/auth/dal";
import { allInstruments, tradingSettings } from "@/server/sim/core";
import { durationLabel, CATEGORY_LABELS, marketsPhrase } from "@/lib/sim/calc";
import { Panel } from "@/components/app/ui";

export const metadata: Metadata = { title: "Trading rules" };

/** Plain-language execution and settlement rules (they mirror src/lib/sim/triggers.ts and src/server/sim). */
export default async function TradingRulesPage() {
  await requireUser("/trading/rules");
  const [settings, instruments] = await Promise.all([tradingSettings(), allInstruments()]);
  const visible = instruments.filter((i) => i.enabled);

  const rules: [string, string[]][] = [
    [
      "Simulated money",
      [
        "The trading terminal uses simulated US dollars in a separate simulated trading account. It is not real money, can't be withdrawn and can't be moved into your real wallets.",
        "Your simulated balance changes only through simulated trading results, commissions and simulated credits or debits made by Trade In Orbit staff. Staff credits and debits appear separately in your statement; they are never shown as trading profit.",
        "Your real crypto balances are never used, reserved or changed by the terminal.",
      ],
    ],
    [
      "Prices",
      [
        visible.some((i) => i.provider === "TWELVE_DATA")
          ? `Crypto prices come from Binance in real time. ${marketsPhrase(visible.filter((i) => i.provider === "TWELVE_DATA").map((i) => i.category)).replace(/^./, (c) => c.toUpperCase())} prices come from Twelve Data.`
          : "Prices come from Binance in real time.",
        "Every price shows whether it is Live, Delayed, Market closed or unavailable. A price older than the instrument's limit is shown as Delayed and can't be traded. We never make up a price.",
        "Bid and ask include the platform spread shown for each instrument. You buy at the ask and sell at the bid; positions close at the opposite price.",
      ],
    ],
    [
      "Execution",
      [
        "Market orders execute on our server at the live price when you confirm. If the price moved more than 0.5% against the price you saw, the order is refused so you can review it.",
        "Each order can only execute once, even if you press the button twice.",
        "Margin required = trade amount ÷ leverage. A trade is accepted only if your free margin covers the margin and the commission.",
        "Commission (where an instrument has one) is charged once, when the position opens.",
      ],
    ],
    [
      "Stop loss, take profit and trailing stops",
      [
        "A stop loss or take profit that the price moves through fills at your level. If the price jumps past it (a gap, for example when a market reopens), it fills at the first available price, which can be worse for a stop loss or better for a take profit.",
        "If one minute's prices touched both your stop loss and take profit, the stop loss is assumed to have been hit first.",
        "A trailing stop follows the best price by the distance you set and only ever moves in your favour.",
        "Positions are checked continuously while terminals are open and at least once a day otherwise; a late check uses the provider's one-minute price history, so the result is the same as if it had been checked on time.",
      ],
    ],
    [
      "Trade duration and expiry",
      [
        `You can choose a duration (${settings.durations.map((d) => durationLabel(d)).join(", ") || "none"}${settings.allowNoExpiry ? ", or until you close it" : ""}). When it ends, the position closes automatically at the market price at that time.`,
        "If the engine runs after the expiry time, the position is settled at the opening price of the minute in which it expired.",
      ],
    ],
    [
      "Pending orders",
      [
        "Buy/sell limit orders fill at your price or better; buy/sell stop orders fill at your price, or at the first available price if the market jumped past it.",
        "If you don't have enough free margin when an order's price is reached, the order is rejected and you are notified.",
        "Orders expire at the time you choose, or stay active until you cancel them.",
      ],
    ],
    [
      "Margin call and stop out",
      [
        "Margin level = equity ÷ used margin × 100%.",
        `At ${settings.marginCallPct}% you get a margin-call notification. At ${settings.stopOutPct}% positions are closed automatically, biggest loss first, until the margin level recovers.`,
        "Stop out only happens at live prices. Your simulated balance can never go below zero: if a loss would exceed your balance, the balance is set to zero (negative balance protection).",
      ],
    ],
    [
      "When market data is unavailable",
      [
        "No trade opens, closes or fills at a stale or missing price.",
        "Stop loss, take profit, expiry and pending orders for that instrument wait until valid prices or price history are available again, then settle by the rules above.",
        "You can't close a position manually while its market is closed or its price is unavailable.",
      ],
    ],
    [
      "Limits",
      [
        `Trade size: ${settings.minTradeUsd.toLocaleString("en-US")} to ${settings.maxTradeUsd.toLocaleString("en-US")} simulated USD per position (notional), within each instrument's lot limits.`,
        `Up to ${settings.maxOpenPositions} open positions and ${settings.maxPendingOrders} pending orders.`,
      ],
    ],
  ];

  return (
    <div className="grid gap-4 sm:gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <div className="space-y-4 sm:space-y-6">
        {rules.map(([title, items]) => (
          <Panel key={title} title={title}>
            <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted marker:text-subtle">
              {items.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </Panel>
        ))}
      </div>
      <Panel
        title="Contract specifications"
        description="Current settings. Leverage and spreads may change; open positions keep their margin."
      >
        <ul className="divide-y divide-line text-sm" data-testid="contract-specs">
          {visible.map((i) => (
            <li key={i.symbol} className="py-3">
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold">{i.symbol}</span>
                <span className="text-xs text-muted">{CATEGORY_LABELS[i.category]}</span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                1 lot = {Number(i.contractSize).toLocaleString("en-US")} · lots {Number(i.minLots)}–{Number(i.maxLots)}{" "}
                (step {Number(i.lotStep)}) · leverage 1:{i.leverage} · spread {i.spreadPoints} points
                {Number(i.commissionPerLot) > 0 ? ` · commission $${Number(i.commissionPerLot).toFixed(2)}/lot` : ""}
                {!i.tradingEnabled ? " · trading paused" : ""}
              </p>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
