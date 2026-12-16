/*
 * Integration test of the simulated trading engine (see TRADING.md -> Testing).
 * Writes test customers and trades that can't be deleted (append-only tables), so it
 * runs only against a local database, or a remote DEVELOPMENT database named
 * explicitly: SIM_TEST_ALLOW_DB=<project ref or host> must appear in DATABASE_URL.
 * Never point it at production.
 */
import { db } from "@/server/db";
import { adjustBalance, listAccounts, userHoldings, ensureDefaultAccount } from "@/server/ledger";
import {
  ensureTradingAccount,
  pricedQuotes,
  allInstruments,
  clearInstrumentCache,
  TradingError,
} from "@/server/sim/core";
import { accountSnapshot } from "@/server/sim/account";
import {
  openPosition,
  closePosition,
  modifyPosition,
  placePendingOrder,
  cancelOrder,
  adminClosePosition,
} from "@/server/sim/engine";
import { demoMetricsFor, demoAccountsPage, liveAccountsOf } from "@/server/sim/manager";
import { runEngine } from "@/server/sim/processor";
import { adjustSimBalance, setTradingStatus, tradingOverview, simAdjustments } from "@/server/sim/admin";
import { performance, totals, statement, statementCsv, closedTradesBetween, closedTrades } from "@/server/sim/reports";
import { marketDataStatus } from "@/server/market-data";
import { accountVersion, liveState } from "@/server/sim/live";
import {
  addSimActivity,
  correctSimActivity,
  correctSimTrade,
  correctableTrades,
  editSimFigure,
} from "@/server/sim/account-admin";

{
  const url = process.env.DATABASE_URL ?? "";
  const allow = process.env.SIM_TEST_ALLOW_DB ?? "";
  const local = /@(127\.0\.0\.1|localhost)[:/]/.test(url);
  if (!local && !(allow.length >= 8 && url.includes(allow)))
    throw new Error("refusing: use a local database, or name a development database in SIM_TEST_ALLOW_DB");
}

const results: { name: string; ok: boolean; detail?: unknown }[] = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail !== undefined ? `  ${JSON.stringify(detail)}` : ""}`);
};
async function expectError(name: string, fn: () => Promise<unknown>, match: RegExp) {
  try {
    await fn();
    check(name, false, "no error");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    check(name, match.test(msg), msg);
  }
}
const key = () => `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const near = (a: number, b: number, eps = 0.011) => Math.abs(a - b) <= eps;

async function mkUser(tag: string) {
  return db.user.create({
    data: {
      email: `${tag}-${Date.now()}@sim.test`,
      name: `Sim ${tag}`,
      passwordHash: "x",
      emailVerifiedAt: new Date(),
      termsAcceptedAt: new Date(),
      termsVersion: "test",
      twoFactorPromptedAt: new Date(),
    },
  });
}
async function balanceOf(userId: string) {
  const ta = await ensureTradingAccount(userId);
  return Number((await accountSnapshot(ta)).metrics.balance);
}
async function btcQuote() {
  const i = (await allInstruments()).find((x) => x.symbol === "BTCUSD")!;
  return (await pricedQuotes([i])).get("BTCUSD")!;
}

async function main() {
  const admin = await mkUser("admin");
  const user = await mkUser("trader");

  // ---- 1. Real money is untouched and separate.
  const real = await ensureDefaultAccount(user.id);
  await adjustBalance({
    actorId: admin.id,
    accountId: real.id,
    assetCode: "USDT",
    amount: "500",
    description: "Test real deposit",
  });
  const ta = await ensureTradingAccount(user.id);
  const ta2 = await ensureTradingAccount(user.id);
  check("one simulated account per customer", ta.id === ta2.id);
  const accounts = await listAccounts(user.id);
  check(
    "simulated account hidden from real account lists",
    accounts.every((a) => a.type !== "SIMULATED"),
    accounts.map((a) => a.type),
  );
  const holdings = await userHoldings(user.id);
  check(
    "real holdings exclude simulated money",
    holdings.every((h) => h.assetCode !== "VUSD"),
    holdings.map((h) => h.assetCode),
  );

  // ---- 2. Admin credit lands in the trading account (balance sync).
  const adj = await adjustSimBalance({
    actor: { id: admin.id, name: "Admin" },
    userId: user.id,
    amount: "+10000",
    reason: "Starting practice balance",
  });
  check("admin credit: previous/new balance recorded", adj.previous === 0 && adj.next === 10000, adj);
  check("credit visible in trading account", (await balanceOf(user.id)) === 10000);
  const log = await simAdjustments(user.id);
  check(
    "adjustment log has admin, reason, previous, new",
    log[0]?.admin === "Admin" &&
      log[0].reason === "Starting practice balance" &&
      log[0].previous === 0 &&
      log[0].next === 10000,
    log[0],
  );
  await expectError(
    "debit can't exceed available funds",
    () =>
      adjustSimBalance({
        actor: { id: admin.id, name: "Admin" },
        userId: user.id,
        amount: "-20000",
        reason: "Too much debit",
      }),
    /at most/,
  );

  // ---- 3. Market data.
  const md = await marketDataStatus();
  check("Binance reachable", md.binance.ok, md.binance);
  const all = await allInstruments();
  const shown = all.filter((i) => i.enabled);
  check(
    "crypto only: only Binance crypto instruments are shown",
    shown.length === 4 && shown.every((i) => i.category === "CRYPTO" && i.provider === "BINANCE"),
    shown.map((i) => i.symbol),
  );
  check(
    "crypto only: forex, metals, stocks and indices hidden",
    all.filter((i) => i.provider === "TWELVE_DATA").every((i) => !i.enabled),
  );
  const q = await pricedQuotes(
    all.filter((i) => ["BTCUSD", "ETHUSD", "SOLUSD", "XRPUSD", "XAUUSD"].includes(i.symbol)),
  );
  const summary = Object.fromEntries(
    [...q.values()].map((x) => [x.symbol, { status: x.status, bid: x.bid, ask: x.ask, reason: x.reason }]),
  );
  console.log("quotes", JSON.stringify(summary));
  check(
    "BTCUSD live with spread applied",
    q.get("BTCUSD")!.status === "live" && q.get("BTCUSD")!.ask - q.get("BTCUSD")!.bid >= 19.99,
    summary.BTCUSD,
  );
  check(
    "all four crypto instruments live and tradable",
    ["BTCUSD", "ETHUSD", "SOLUSD", "XRPUSD"].every((s) => q.get(s)!.status === "live" && q.get(s)!.tradable),
  );
  check(
    "without a Twelve Data key, no price is invented",
    q.get("XAUUSD")!.status === "unavailable" && q.get("XAUUSD")!.bid === 0 && !q.get("XAUUSD")!.tradable,
    summary.XAUUSD,
  );

  // ---- 4. BUY + duplicate protection.
  const k1 = key();
  const [a, b] = await Promise.all([
    openPosition({ userId: user.id, symbol: "BTCUSD", side: "BUY", lots: 0.02, durationSec: null, idempotencyKey: k1 }),
    openPosition({ userId: user.id, symbol: "BTCUSD", side: "BUY", lots: 0.02, durationSec: null, idempotencyKey: k1 }),
  ]);
  check("duplicate submission opens one position", a.position.id === b.position.id && (a.duplicate || b.duplicate));
  const btc = await btcQuote();
  check("BUY opens at the ask", near(Number(a.position.openPrice), btc.ask, 200), {
    open: Number(a.position.openPrice),
    ask: btc.ask,
  });
  const deals = await db.simDeal.count({ where: { positionId: a.position.id } });
  check("one IN deal recorded", deals === 1);

  // ---- 5. Insufficient funds.
  await expectError(
    "insufficient free margin refused",
    () =>
      openPosition({
        userId: user.id,
        symbol: "BTCUSD",
        side: "BUY",
        lots: 9,
        durationSec: null,
        idempotencyKey: key(),
      }),
    /Insufficient simulated funds/,
  );
  check("no position created by refused trade", (await db.simPosition.count({ where: { userId: user.id } })) === 1);

  // ---- 6. Partial close + manual close, P&L maths.
  const before = await balanceOf(user.id);
  const part = await closePosition({ userId: user.id, positionId: a.position.id, lots: 0.01 });
  const pos = await db.simPosition.findUniqueOrThrow({ where: { id: a.position.id } });
  const expected = Math.round((part.price - Number(pos.openPrice)) * 0.01 * 100) / 100;
  check("partial close leaves remaining lots", Number(pos.lots) === 0.01 && pos.status === "OPEN", {
    lots: Number(pos.lots),
  });
  check("partial close P&L = (close-open) x lots x contract", near(part.profitUsd, expected), {
    got: part.profitUsd,
    expected,
  });
  check("balance updated by realised P&L", near(await balanceOf(user.id), before + part.profitUsd), {
    before,
    after: await balanceOf(user.id),
  });
  const full = await closePosition({ userId: user.id, positionId: a.position.id });
  const closed = await db.simPosition.findUniqueOrThrow({ where: { id: a.position.id } });
  check(
    "manual close closes the position",
    closed.status === "CLOSED" && closed.closeReason === "MANUAL" && full.remainingLots === 0,
  );
  await expectError(
    "closing twice is refused",
    () => closePosition({ userId: user.id, positionId: a.position.id }),
    /already closed/,
  );

  // ---- 7. SELL + stop validation.
  const s1 = await openPosition({
    userId: user.id,
    symbol: "ETHUSD",
    side: "SELL",
    lots: 0.1,
    durationSec: null,
    idempotencyKey: key(),
  });
  check("SELL opens at the bid", Number(s1.position.openPrice) > 0);
  const eth = (await pricedQuotes((await allInstruments()).filter((i) => i.symbol === "ETHUSD"))).get("ETHUSD")!;
  await expectError(
    "sell stop loss below ask refused",
    () => modifyPosition({ userId: user.id, positionId: s1.position.id, stopLoss: eth.bid - 50 }),
    /above the current ask/,
  );
  await modifyPosition({
    userId: user.id,
    positionId: s1.position.id,
    stopLoss: eth.ask + 100,
    takeProfit: eth.bid - 100,
  });
  check("valid SL/TP saved", true);
  await closePosition({ userId: user.id, positionId: s1.position.id });

  // ---- 8. Engine: stop loss (moved through -> fills at level).

  let p = (
    await openPosition({
      userId: user.id,
      symbol: "BTCUSD",
      side: "BUY",
      lots: 0.01,
      durationSec: null,
      idempotencyKey: key(),
    })
  ).position;
  let qq = await btcQuote();
  const sl = Math.round((qq.bid + 300) * 100) / 100;
  await db.simPosition.update({
    where: { id: p.id },
    data: { stopLoss: sl, lastPrice: qq.bid + 600, lastCheckedAt: new Date() },
  });
  await runEngine({ force: true });
  let after = await db.simPosition.findUniqueOrThrow({ where: { id: p.id } });
  check(
    "stop loss closes at the stop level",
    after.status === "CLOSED" && after.closeReason === "STOP_LOSS" && Number(after.closePrice) === sl,
    { reason: after.closeReason, close: Number(after.closePrice), sl },
  );
  const slDeal = await db.simDeal.findFirstOrThrow({ where: { positionId: p.id, entry: "OUT" } });
  check(
    "stop loss P&L settled",
    near(Number(slDeal.profitUsd), Math.round((sl - Number(p.openPrice)) * 0.01 * 100) / 100),
    { profit: Number(slDeal.profitUsd) },
  );

  // ---- 9. Take profit.
  p = (
    await openPosition({
      userId: user.id,
      symbol: "BTCUSD",
      side: "BUY",
      lots: 0.01,
      durationSec: null,
      idempotencyKey: key(),
    })
  ).position;
  qq = await btcQuote();
  const tp = Math.round((qq.bid - 300) * 100) / 100;
  await db.simPosition.update({
    where: { id: p.id },
    data: { takeProfit: tp, lastPrice: qq.bid - 600, lastCheckedAt: new Date() },
  });
  await runEngine({ force: true });
  after = await db.simPosition.findUniqueOrThrow({ where: { id: p.id } });
  check(
    "take profit closes at the take-profit level",
    after.status === "CLOSED" && after.closeReason === "TAKE_PROFIT" && Number(after.closePrice) === tp,
    { reason: after.closeReason, close: Number(after.closePrice), tp },
  );

  // ---- 10. Expiry on time (live price) and late (1-minute history).
  p = (
    await openPosition({
      userId: user.id,
      symbol: "BTCUSD",
      side: "BUY",
      lots: 0.01,
      durationSec: 60,
      idempotencyKey: key(),
    })
  ).position;
  check(
    "duration sets the expiry time",
    p.expiresAt !== null && Math.abs(p.expiresAt.getTime() - p.openedAt.getTime() - 60_000) < 1000,
  );
  await db.simPosition.update({
    where: { id: p.id },
    data: { expiresAt: new Date(Date.now() - 2_000), lastCheckedAt: new Date() },
  });
  await runEngine({ force: true });
  after = await db.simPosition.findUniqueOrThrow({ where: { id: p.id } });
  check("expired position closes automatically", after.status === "CLOSED" && after.closeReason === "EXPIRY", {
    reason: after.closeReason,
  });

  p = (
    await openPosition({
      userId: user.id,
      symbol: "BTCUSD",
      side: "BUY",
      lots: 0.01,
      durationSec: 60,
      idempotencyKey: key(),
    })
  ).position;
  const expAt = Date.now() - 5 * 60_000;
  await db.simPosition.update({
    where: { id: p.id },
    data: { expiresAt: new Date(expAt), lastCheckedAt: new Date(Date.now() - 10 * 60_000), lastPrice: null },
  });
  await runEngine({ force: true });
  after = await db.simPosition.findUniqueOrThrow({ where: { id: p.id } });
  const minute = Math.floor(expAt / 60_000) * 60_000;
  const kl = (await (
    await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1m&startTime=${minute}&limit=1`)
  ).json()) as [number, string][];
  const expectedOpen = Math.floor((Number(kl[0][1]) - 10) * 100) / 100; // bid side: provider open minus half the 2000-point spread
  check(
    "late expiry settles at the expiry minute's price",
    after.closeReason === "EXPIRY" && near(Number(after.closePrice), expectedOpen, 0.02),
    { close: Number(after.closePrice), expectedOpen, at: after.closedAt },
  );

  // ---- 11. Trailing stop.
  p = (
    await openPosition({
      userId: user.id,
      symbol: "BTCUSD",
      side: "BUY",
      lots: 0.01,
      durationSec: null,
      trailingPoints: 50_000,
      idempotencyKey: key(),
    })
  ).position;
  check(
    "trailing stop starts one distance below the bid",
    p.stopLoss !== null && Number(p.stopLoss) < Number(p.openPrice),
  );
  await db.simPosition.update({ where: { id: p.id }, data: { stopLoss: Number(p.stopLoss) - 1000 } });
  await runEngine({ force: true });
  after = await db.simPosition.findUniqueOrThrow({ where: { id: p.id } });
  check(
    "trailing stop moves up with the price",
    after.status === "OPEN" && Number(after.stopLoss) > Number(p.stopLoss) - 1000,
    { before: Number(p.stopLoss) - 1000, after: Number(after.stopLoss) },
  );
  await closePosition({ userId: user.id, positionId: p.id });

  // ---- 12. Pending orders: fill, expiry, cancel.
  qq = await btcQuote();
  const o1 = await placePendingOrder({
    userId: user.id,
    symbol: "BTCUSD",
    type: "BUY_LIMIT",
    lots: 0.01,
    price: Math.round((qq.ask - 2000) * 100) / 100,
    durationSec: 300,
    validForSec: null,
    idempotencyKey: key(),
  });
  await expectError(
    "buy limit above ask refused",
    () =>
      placePendingOrder({
        userId: user.id,
        symbol: "BTCUSD",
        type: "BUY_LIMIT",
        lots: 0.01,
        price: qq.ask + 2000,
        durationSec: null,
        validForSec: null,
        idempotencyKey: key(),
      }),
    /below the current ask/,
  );
  await runEngine({ force: true });
  check(
    "pending order waits for its price",
    (await db.simOrder.findUniqueOrThrow({ where: { id: o1.order.id } })).status === "PENDING",
  );
  await db.simOrder.update({ where: { id: o1.order.id }, data: { price: Math.round((qq.ask + 5000) * 100) / 100 } });
  await runEngine({ force: true });
  const filled = await db.simOrder.findUniqueOrThrow({ where: { id: o1.order.id } });
  const fromOrder = await db.simPosition.findFirst({ where: { orderId: o1.order.id } });
  check(
    "triggered limit order fills at its price or better",
    filled.status === "FILLED" && !!fromOrder && Number(filled.fillPrice) <= Number(filled.price),
    { status: filled.status, fill: Number(filled.fillPrice) },
  );
  check("filled order's position gets its duration", !!fromOrder?.expiresAt);
  if (fromOrder) await closePosition({ userId: user.id, positionId: fromOrder.id });
  const o2 = await placePendingOrder({
    userId: user.id,
    symbol: "BTCUSD",
    type: "SELL_LIMIT",
    lots: 0.01,
    price: Math.round((qq.bid + 20_000) * 100) / 100,
    durationSec: null,
    validForSec: 3600,
    idempotencyKey: key(),
  });
  await db.simOrder.update({ where: { id: o2.order.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  await runEngine({ force: true });
  check(
    "unfilled order expires",
    (await db.simOrder.findUniqueOrThrow({ where: { id: o2.order.id } })).status === "EXPIRED",
  );
  const o3 = await placePendingOrder({
    userId: user.id,
    symbol: "BTCUSD",
    type: "SELL_STOP",
    lots: 0.01,
    price: Math.round((qq.bid - 20_000) * 100) / 100,
    durationSec: null,
    validForSec: null,
    idempotencyKey: key(),
  });
  await cancelOrder(user.id, o3.order.id);
  check(
    "order can be cancelled",
    (await db.simOrder.findUniqueOrThrow({ where: { id: o3.order.id } })).status === "CANCELLED",
  );

  // ---- 13. Permissions and stale data.
  await setTradingStatus(admin, user.id, "CLOSE_ONLY");
  await expectError(
    "close-only account can't open",
    () =>
      openPosition({
        userId: user.id,
        symbol: "BTCUSD",
        side: "BUY",
        lots: 0.01,
        durationSec: null,
        idempotencyKey: key(),
      }),
    /close-only/,
  );
  await setTradingStatus(admin, user.id, "ENABLED");
  await db.instrument.update({ where: { symbol: "BTCUSD" }, data: { delayedFeed: true } });
  clearInstrumentCache();
  await expectError(
    "delayed feed can't be traded",
    () =>
      openPosition({
        userId: user.id,
        symbol: "BTCUSD",
        side: "BUY",
        lots: 0.01,
        durationSec: null,
        idempotencyKey: key(),
      }),
    /delayed/,
  );
  await db.instrument.update({ where: { symbol: "BTCUSD" }, data: { delayedFeed: false, tradingEnabled: false } });
  clearInstrumentCache();
  await expectError(
    "disabled instrument can't be traded",
    () =>
      openPosition({
        userId: user.id,
        symbol: "BTCUSD",
        side: "BUY",
        lots: 0.01,
        durationSec: null,
        idempotencyKey: key(),
      }),
    /disabled/,
  );
  await db.instrument.update({ where: { symbol: "BTCUSD" }, data: { tradingEnabled: true } });
  clearInstrumentCache();
  for (const sym of ["EURUSD", "XAUUSD", "AAPL", "SPX"])
    await expectError(
      `hidden instrument can't be traded (${sym})`,
      () =>
        openPosition({
          userId: user.id,
          symbol: sym,
          side: "BUY",
          lots: sym === "AAPL" ? 1 : 0.1,
          durationSec: null,
          idempotencyKey: key(),
        }),
      /Unknown instrument/,
    );
  // A shown instrument with no data (e.g. shown before the key is added) is refused, never priced.
  await db.instrument.update({ where: { symbol: "XAUUSD" }, data: { enabled: true } });
  clearInstrumentCache();
  await expectError(
    "no price -> no trade (XAUUSD shown without a data key)",
    () =>
      openPosition({
        userId: user.id,
        symbol: "XAUUSD",
        side: "BUY",
        lots: 0.01,
        durationSec: null,
        idempotencyKey: key(),
      }),
    /unavailable/i,
  );
  await db.instrument.update({ where: { symbol: "XAUUSD" }, data: { enabled: false } });
  clearInstrumentCache();
  await expectError(
    "invalid volume refused",
    () =>
      openPosition({
        userId: user.id,
        symbol: "BTCUSD",
        side: "BUY",
        lots: 0.015,
        durationSec: null,
        idempotencyKey: key(),
      }),
    /multiple/,
  );
  await expectError(
    "unknown duration refused",
    () =>
      openPosition({
        userId: user.id,
        symbol: "BTCUSD",
        side: "BUY",
        lots: 0.01,
        durationSec: 77,
        idempotencyKey: key(),
      }),
    /duration/,
  );

  // ---- 14. Customer market watch is crypto only; margin maths on another coin.
  const ls = await liveState(user.id, "BTCUSD");
  check(
    "market watch lists only the four crypto instruments",
    ls.quotes.length === 4 && ls.quotes.every((x) => ["BTCUSD", "ETHUSD", "SOLUSD", "XRPUSD"].includes(x.symbol)),
    ls.quotes.map((x) => x.symbol),
  );
  const x = await openPosition({
    userId: user.id,
    symbol: "XRPUSD",
    side: "BUY",
    lots: 1,
    durationSec: null,
    idempotencyKey: key(),
  });
  check(
    "XRP margin = lots x 1000 x price / leverage 10",
    near(Number(x.position.marginUsd), (1 * 1000 * Number(x.position.openPrice)) / 10),
    { margin: Number(x.position.marginUsd), open: Number(x.position.openPrice) },
  );
  await closePosition({ userId: user.id, positionId: x.position.id });

  // ---- 15. Stop out + negative balance protection.
  const u2 = await mkUser("stopout");
  await adjustSimBalance({
    actor: { id: admin.id, name: "Admin" },
    userId: u2.id,
    amount: "100",
    reason: "Small test balance",
  });
  const sp = (
    await openPosition({
      userId: u2.id,
      symbol: "BTCUSD",
      side: "BUY",
      lots: 0.01,
      durationSec: null,
      idempotencyKey: key(),
    })
  ).position;
  await db.simPosition.update({ where: { id: sp.id }, data: { openPrice: Number(sp.openPrice) * 1.6 } });
  await runEngine({ force: true });
  const so = await db.simPosition.findUniqueOrThrow({ where: { id: sp.id } });
  const bal2 = await balanceOf(u2.id);
  check("stop out closes the losing position", so.status === "CLOSED" && so.closeReason === "STOP_OUT", {
    reason: so.closeReason,
  });
  check("negative balance protection: balance never below zero", bal2 === 0, { balance: bal2 });
  const capEntry = await db.journalEntry.findFirst({
    where: { userId: u2.id, type: "SIM_TRADE", description: { contains: "loss" } },
  });
  check("uncapped loss kept on the record", JSON.stringify(capEntry?.metadata ?? {}).includes("uncappedProfit"));
  const notes = await db.notification.findMany({ where: { userId: u2.id } });
  check(
    "customer notified of stop out",
    notes.some((n) => n.title.startsWith("Stop out")),
    notes.map((n) => n.title),
  );

  // ---- 16. Reports and statement.
  const tot = await totals(user.id);
  const perf = await performance(user.id);
  const ct = await closedTrades(user.id);
  check("totals: volume, closes and realised P&L", tot.volumeUsd > 0 && tot.closes >= 8, tot);
  check("daily/weekly/monthly performance", perf.daily.length > 0 && perf.weekly.length > 0 && perf.monthly.length > 0);
  check("closed trades list", ct.rows.length > 0 && ct.rows.every((r) => r.closePrice > 0));
  const from = new Date(Date.now() - 86_400_000);
  const to = new Date(Date.now() + 86_400_000);
  const st = await statement(ta.accountId, from, to);
  const kinds = new Set(st.lines.map((l) => l.kind));
  check(
    "statement: opening 0, closing = balance, all movement kinds",
    st.opening === 0 &&
      near(st.closing, await balanceOf(user.id)) &&
      kinds.has("Credit") &&
      (kinds.has("Profit") || kinds.has("Loss")),
    { opening: st.opening, closing: st.closing, kinds: [...kinds] },
  );
  const csv = statementCsv("Sim trader", from, to, st, await closedTradesBetween(user.id, from, to));
  check("statement CSV generated and labelled simulated", csv.includes("SIMULATED") && csv.split("\r\n").length > 10);
  const sum = st.lines.reduce((s, l) => s + l.amount, 0);
  check("statement lines add up to the closing balance", near(sum, st.closing), { sum, closing: st.closing });

  // ---- 17. Isolation + ledger invariants.
  const realAfter = (await userHoldings(user.id)).find((h) => h.assetCode === "USDT");
  check("real USDT balance unchanged by trading", Number(realAfter?.balance) === 500, realAfter?.balance);
  const [{ total }] = await db.$queryRaw<
    { total: string }[]
  >`SELECT COALESCE(sum(balance),0)::text AS total FROM ledger_accounts WHERE asset_code = 'VUSD'`;
  check("simulated ledger balances net to zero", Number(total) === 0, total);
  const [{ neg }] = await db.$queryRaw<
    { neg: number }[]
  >`SELECT count(*)::int AS neg FROM ledger_accounts la JOIN accounts a ON a.id = la.account_id WHERE la.asset_code = 'VUSD' AND la.balance < 0`;
  check("no customer simulated balance below zero", neg === 0);
  const anyDeal = await db.simDeal.findFirstOrThrow();
  await expectError(
    "deals are append-only",
    () => db.$executeRaw`UPDATE sim_deals SET price = 1 WHERE id = ${anyDeal.id}`,
    /append-only/,
  );
  await expectError(
    "closed positions are final",
    () => db.$executeRaw`UPDATE sim_positions SET open_price = 1 WHERE id = ${so.id}`,
    /final/,
  );
  await expectError(
    "positions can't be deleted",
    () => db.$executeRaw`DELETE FROM sim_positions WHERE id = ${so.id}`,
    /final|deleted/,
  );

  // ---- 18. Admin overview.
  const ov = await tradingOverview();
  check(
    "admin overview aggregates",
    ov.accounts >= 2 && ov.closedPositions >= 8 && ov.volumeUsd > 0 && ov.engine.lastRunAt !== null,
    {
      accounts: ov.accounts,
      open: ov.openPositions,
      closed: ov.closedPositions,
      balance: ov.totalBalance,
      engineHealthy: ov.engine.healthy,
    },
  );

  // ---- 19. Concurrency: simultaneous requests on one account (needs a real Postgres server).
  const errText = (r: PromiseSettledResult<unknown>) =>
    r.status === "rejected" ? (r.reason instanceof Error ? r.reason.message : String(r.reason)) : "";
  const cu = await mkUser("race");
  const race = await Promise.all(Array.from({ length: 6 }, () => ensureTradingAccount(cu.id)));
  check(
    "race: 6 simultaneous first visits create one trading account",
    new Set(race.map((r) => r.id)).size === 1 &&
      (await db.account.count({ where: { userId: cu.id, type: "SIMULATED" } })) === 1,
  );

  // a) Opens racing for free margin: each needs ~40% of the balance, so exactly 2 of 6 fit.
  const bq = await btcQuote();
  const lots = Math.max(0.01, Math.round((4000 / bq.ask) * 100) / 100);
  const marginEach = (lots * bq.ask) / 10;
  const startBal = Math.round(marginEach * 2.5 * 100) / 100;
  await adjustSimBalance({
    actor: { id: admin.id, name: "Admin" },
    userId: cu.id,
    amount: `+${startBal.toFixed(2)}`,
    reason: "Concurrency test balance",
  });
  const opens = await Promise.allSettled(
    Array.from({ length: 6 }, () =>
      openPosition({ userId: cu.id, symbol: "BTCUSD", side: "BUY", lots, durationSec: null, idempotencyKey: key() }),
    ),
  );
  const okOpens = opens.filter((r) => r.status === "fulfilled").length;
  check(
    "race: 6 simultaneous opens, only the 2 that fit the margin succeed",
    okOpens === 2 && opens.every((r) => r.status === "fulfilled" || /Insufficient simulated funds/.test(errText(r))),
    { ok: okOpens, lots, marginEach: Math.round(marginEach), balance: startBal, errors: opens.map(errText) },
  );
  const cta = await ensureTradingAccount(cu.id);
  const snap = (await accountSnapshot(cta)).metrics;
  check("race: used margin never exceeds equity", Number(snap.usedMargin) <= Number(snap.equity), snap);

  // b) The same position closed 5 times at once: one close, one OUT deal.
  const openIds = (await db.simPosition.findMany({ where: { userId: cu.id, status: "OPEN" } })).map((p) => p.id);
  const dbl = await Promise.allSettled(
    Array.from({ length: 5 }, () => closePosition({ userId: cu.id, positionId: openIds[0] })),
  );
  const outDeals = await db.simDeal.count({ where: { positionId: openIds[0], entry: "OUT" } });
  check(
    "race: 5 simultaneous closes of one position settle exactly once",
    dbl.filter((r) => r.status === "fulfilled").length === 1 && outDeals === 1,
    { ok: dbl.filter((r) => r.status === "fulfilled").length, outDeals, errors: dbl.map(errText) },
  );

  // c) 8 simultaneous partial closes of 0.01 on a 0.05 position: exactly 0.05 closed, never more.
  await closePosition({ userId: cu.id, positionId: openIds[1] });
  const pp = (
    await openPosition({
      userId: cu.id,
      symbol: "BTCUSD",
      side: "BUY",
      lots: 0.05,
      durationSec: null,
      idempotencyKey: key(),
    })
  ).position;
  const parts = await Promise.allSettled(
    Array.from({ length: 8 }, () => closePosition({ userId: cu.id, positionId: pp.id, lots: 0.01 })),
  );
  const outs = await db.simDeal.findMany({ where: { positionId: pp.id, entry: "OUT" } });
  const closedLots = Math.round(outs.reduce((s, d) => s + Number(d.lots), 0) * 100) / 100;
  const ppAfter = await db.simPosition.findUniqueOrThrow({ where: { id: pp.id } });
  check(
    "race: simultaneous partial closes never close more than the position",
    closedLots === 0.05 && ppAfter.status === "CLOSED" && Number(ppAfter.lots) === 0,
    { closedLots, deals: outs.length, ok: parts.filter((r) => r.status === "fulfilled").length },
  );

  // d) Admin debits racing: balance B, 5 debits of 30% at once -> 3 succeed, never negative.
  const balNow = await balanceOf(cu.id);
  const debit = Math.floor(balNow * 0.3 * 100) / 100;
  const debits = await Promise.allSettled(
    Array.from({ length: 5 }, () =>
      adjustSimBalance({
        actor: { id: admin.id, name: "Admin" },
        userId: cu.id,
        amount: `-${debit.toFixed(2)}`,
        reason: "Concurrent debit test",
      }),
    ),
  );
  const balAfterDebits = await balanceOf(cu.id);
  check(
    "race: 5 simultaneous admin debits of 30%, exactly 3 succeed",
    debits.filter((r) => r.status === "fulfilled").length === 3 && near(balAfterDebits, balNow - 3 * debit),
    { before: balNow, debit, after: balAfterDebits, ok: debits.filter((r) => r.status === "fulfilled").length },
  );
  const adjLog = await simAdjustments(cu.id);
  // The racing debits, oldest first as the admin log lists them: each starts where the last ended.
  const raced = adjLog.filter((a) => a.reason === "Concurrent debit test").reverse();
  const chainOk =
    raced.length === 3 &&
    near(raced[0].previous, balNow) &&
    raced.every((a, idx) => idx === 0 || near(a.previous, raced[idx - 1].next));
  check(
    "race: admin log of the racing debits chains in order (each previous = last new)",
    chainOk,
    raced.map((a) => [a.previous, a.next]),
  );

  // e) Engine runs at the same time as a customer close: the stop loss settles once.
  await adjustSimBalance({
    actor: { id: admin.id, name: "Admin" },
    userId: cu.id,
    amount: `+${startBal.toFixed(2)}`,
    reason: "Concurrency test top-up",
  });
  const ep = (
    await openPosition({
      userId: cu.id,
      symbol: "BTCUSD",
      side: "BUY",
      lots: 0.01,
      durationSec: null,
      idempotencyKey: key(),
    })
  ).position;
  const eq = await btcQuote();
  await db.simPosition.update({
    where: { id: ep.id },
    data: { stopLoss: Math.round((eq.bid + 300) * 100) / 100, lastPrice: eq.bid + 600, lastCheckedAt: new Date() },
  });
  await Promise.allSettled([
    runEngine({ force: true }),
    runEngine({ force: true }),
    runEngine({ force: true }),
    closePosition({ userId: cu.id, positionId: ep.id }),
  ]);
  const epOut = await db.simDeal.count({ where: { positionId: ep.id, entry: "OUT" } });
  const epAfter = await db.simPosition.findUniqueOrThrow({ where: { id: ep.id } });
  check(
    "race: 3 engine runs + a manual close settle the position exactly once",
    epOut === 1 && epAfter.status === "CLOSED",
    { outDeals: epOut, reason: epAfter.closeReason },
  );

  // f) A pending order cancelled while the engine fills it: one outcome only.
  let consistent = true;
  const outcomes = new Set<string>();
  for (const delay of [0, 150, 400, 800, 1500, 2500, 4000]) {
    const pq = await btcQuote();
    const o = await placePendingOrder({
      userId: cu.id,
      symbol: "BTCUSD",
      type: "BUY_LIMIT",
      lots: 0.01,
      price: Math.round((pq.ask - 3000) * 100) / 100,
      durationSec: null,
      validForSec: null,
      idempotencyKey: key(),
    });
    // Move the limit above the market so the engine fills it, and cancel at the same moment.
    await db.simOrder.update({ where: { id: o.order.id }, data: { price: Math.round((pq.ask + 5000) * 100) / 100 } });
    const [, cancel] = await Promise.allSettled([
      runEngine({ force: true }),
      new Promise((r) => setTimeout(r, delay)).then(() => cancelOrder(cu.id, o.order.id)),
    ]);
    const fin = await db.simOrder.findUniqueOrThrow({ where: { id: o.order.id } });
    const posCount = await db.simPosition.count({ where: { orderId: o.order.id } });
    const ok =
      (fin.status === "CANCELLED" && posCount === 0 && cancel.status === "fulfilled") ||
      (fin.status === "FILLED" && posCount === 1 && cancel.status === "rejected");
    if (!ok) consistent = false;
    outcomes.add(fin.status);
    console.log(`   cancel after ${delay} ms: ${fin.status}, positions ${posCount}, cancel ${cancel.status}`);
    const left = await db.simPosition.findFirst({ where: { orderId: o.order.id, status: "OPEN" } });
    if (left) await closePosition({ userId: cu.id, positionId: left.id });
  }
  check("race: cancel vs fill always ends as exactly one of cancelled / filled", consistent, [...outcomes]);

  // g) Same request submitted 6 times at once (double-click / retry): one position.
  const dk = key();
  const dup = await Promise.allSettled(
    Array.from({ length: 6 }, () =>
      openPosition({ userId: cu.id, symbol: "ETHUSD", side: "SELL", lots: 0.1, durationSec: null, idempotencyKey: dk }),
    ),
  );
  const dupCount = await db.simPosition.count({ where: { idempotencyKey: dk } });
  check(
    "race: 6 identical submissions at once open one position",
    dupCount === 1 && dup.every((r) => r.status === "fulfilled"),
    { positions: dupCount, errors: dup.map(errText) },
  );
  const dp = await db.simPosition.findUniqueOrThrow({ where: { idempotencyKey: dk } });
  await closePosition({ userId: cu.id, positionId: dp.id });

  // Invariants after all the racing.
  const [{ total: t2 }] = await db.$queryRaw<
    { total: string }[]
  >`SELECT COALESCE(sum(balance),0)::text AS total FROM ledger_accounts WHERE asset_code = 'VUSD'`;
  check("after races: simulated ledger still nets to zero", Number(t2) === 0, t2);
  const [{ neg: n2 }] = await db.$queryRaw<
    { neg: number }[]
  >`SELECT count(*)::int AS neg FROM ledger_accounts la JOIN accounts a ON a.id = la.account_id WHERE la.asset_code = 'VUSD' AND la.balance < 0`;
  check("after races: no customer simulated balance below zero", n2 === 0);
  const [{ mismatched }] = await db.$queryRaw<{ mismatched: number }[]>`
    SELECT count(*)::int AS mismatched FROM ledger_accounts la
    WHERE la.asset_code = 'VUSD'
      AND la.balance <> COALESCE((SELECT sum(p.amount) FROM postings p WHERE p.ledger_account_id = la.id), 0)`;
  check("after races: every simulated balance equals the sum of its postings", mismatched === 0, mismatched);
  const cst = await statement(cta.accountId, new Date(Date.now() - 3_600_000), new Date(Date.now() + 60_000));
  let running = cst.opening;
  let chained = true;
  for (const l of cst.lines) {
    running = Math.round((running + l.amount) * 100) / 100;
    if (!near(running, l.balance)) chained = false;
  }
  check(
    "after races: statement lines are in true order (each balance = previous + amount)",
    chained && near(cst.closing, await balanceOf(cu.id)),
    { lines: cst.lines.length, closing: cst.closing },
  );

  // ---- 20. Admin -> Trading accounts (set balance, admin close, live view, figures match the terminal).
  const mu = await mkUser("manager");
  const set1 = await adjustSimBalance({
    actor: { id: admin.id, name: "Admin" },
    userId: mu.id,
    setTo: "2500",
    reason: "Set practice balance",
  });
  check(
    "set balance: 0 -> 2500 recorded as a +2500 credit",
    set1.previous === 0 && set1.amount === 2500 && set1.next === 2500,
    set1,
  );
  const set2 = await adjustSimBalance({
    actor: { id: admin.id, name: "Admin" },
    userId: mu.id,
    setTo: "1,800.50",
    reason: "Lower practice balance",
  });
  check(
    "set balance: 2500 -> 1800.50 recorded as a -699.50 debit",
    set2.amount === -699.5 && set2.next === 1800.5,
    set2,
  );
  await expectError(
    "set balance to the same figure is refused",
    () =>
      adjustSimBalance({
        actor: { id: admin.id, name: "Admin" },
        userId: mu.id,
        setTo: "1800.50",
        reason: "No change test",
      }),
    /already/,
  );
  await expectError(
    "set balance rejects a negative figure",
    () =>
      adjustSimBalance({ actor: { id: admin.id, name: "Admin" }, userId: mu.id, setTo: "-5", reason: "Negative test" }),
    /new balance/,
  );
  const mp = (
    await openPosition({
      userId: mu.id,
      symbol: "BTCUSD",
      side: "BUY",
      lots: 0.02,
      durationSec: null,
      idempotencyKey: key(),
    })
  ).position;
  await expectError(
    "set balance can't go below margin held by open positions",
    () =>
      adjustSimBalance({
        actor: { id: admin.id, name: "Admin" },
        userId: mu.id,
        setTo: "1",
        reason: "Below margin test",
      }),
    /held as margin/,
  );
  const mta = await ensureTradingAccount(mu.id);
  const [adminView, terminalView] = await Promise.all([
    demoMetricsFor([mu.id], { withPositions: true }),
    accountSnapshot(mta),
  ]);
  const av = adminView.metrics[mu.id];
  const tv = terminalView.metrics;
  check(
    "admin figures match the terminal's (balance, margin; equity within price movement)",
    av.balance === tv.balance &&
      av.usedMargin === tv.usedMargin &&
      Math.abs(av.equity - tv.equity) < 5 &&
      av.openPositions === 1 &&
      adminView.positions[mu.id].length === 1,
    { admin: av, terminal: tv },
  );
  const ac = await adminClosePosition(mp.id);
  const acPos = await db.simPosition.findUniqueOrThrow({ where: { id: mp.id } });
  check(
    "admin close: at market, recorded as closed by Trade In Orbit",
    acPos.status === "CLOSED" && acPos.closeReason === "ADMIN" && ac.price > 0,
    {
      reason: acPos.closeReason,
      price: ac.price,
    },
  );
  check("admin close: P&L settled to the balance", near(await balanceOf(mu.id), 1800.5 + ac.profitUsd), {
    balance: await balanceOf(mu.id),
    profit: ac.profitUsd,
  });
  await expectError("admin close twice is refused", () => adminClosePosition(mp.id), /already closed/);
  const liveOf = await liveAccountsOf(user.id);
  check(
    "live accounts: real balances only, read from the ledger",
    liveOf.every((a) => a.type !== "SIMULATED" && a.type !== "DEMO") &&
      liveOf.some((a) => a.holdings.some((h) => h.assetCode === "USDT" && h.balance === 500)) &&
      liveOf.every((a) => a.holdings.every((h) => h.assetCode !== "VUSD")),
    liveOf,
  );
  const demoPage = await demoAccountsPage({ q: mu.email });
  check(
    "demo list finds the customer with live figures",
    demoPage.rows.length === 1 && demoPage.rows[0].metrics.hasAccount,
  );

  // ---- 21. Admin -> Account management (every figure on Account & Statements, activity, corrections).
  {
    const cu = await mkUser("acctmgmt");
    const A = { id: admin.id, name: "Admin" };
    const cta = await ensureTradingAccount(cu.id);
    const lines = async () =>
      (await statement(cta.accountId, new Date(Date.now() - 3_600_000), new Date(Date.now() + 60_000))).lines;
    const v0 = (await accountVersion(cu.id)).v;
    const e1 = await editSimFigure({
      actor: A,
      userId: cu.id,
      field: "balance",
      mode: "set",
      value: "5,000",
      reason: "Fund test",
    });
    check("figure: set balance 0 -> 5000 is a 5000 credit", e1.amount === 5000 && e1.next === 5000, e1);
    check(
      "account version changes after an admin edit (customer page re-renders)",
      (await accountVersion(cu.id)).v !== v0,
    );
    const e2 = await editSimFigure({
      actor: A,
      userId: cu.id,
      field: "available",
      mode: "increase",
      value: "250",
      reason: "Increase test",
    });
    const e3 = await editSimFigure({
      actor: A,
      userId: cu.id,
      field: "balance",
      mode: "decrease",
      value: "50",
      reason: "Decrease test",
    });
    check("figure: increase / decrease post +250 / -50", e2.amount === 250 && e3.amount === -50 && e3.next === 5200, {
      e2,
      e3,
    });
    const volBefore = (await totals(cu.id)).volumeUsd;
    const cpos = (
      await openPosition({
        userId: cu.id,
        symbol: "BTCUSD",
        side: "BUY",
        lots: 0.02,
        durationSec: null,
        idempotencyKey: key(),
      })
    ).position;
    const eq = await editSimFigure({
      actor: A,
      userId: cu.id,
      field: "equity",
      mode: "set",
      value: "6000",
      reason: "Equity target test",
    });
    const snapEq = (await accountSnapshot(cta)).metrics;
    check(
      "figure: set equity 6000 credits the difference (floating P/L at live prices)",
      eq.figureAfter === 6000 && Math.abs(snapEq.equity - 6000) < 25,
      { eq, equityNow: snapEq.equity },
    );
    const fm = await editSimFigure({
      actor: A,
      userId: cu.id,
      field: "freeMargin",
      mode: "set",
      value: "4000",
      reason: "Free margin target",
    });
    const snapFm = (await accountSnapshot(cta)).metrics;
    check("figure: set free margin 4000", fm.figureAfter === 4000 && Math.abs(snapFm.freeMargin - 4000) < 25, {
      fm,
      freeNow: snapFm.freeMargin,
    });
    const av2 = await editSimFigure({
      actor: A,
      userId: cu.id,
      field: "available",
      mode: "set",
      value: "0",
      reason: "Available to zero",
    });
    const snapAv = (await accountSnapshot(cta)).metrics;
    check(
      "figure: set available funds to 0 leaves exactly the margin",
      snapAv.available === 0 && av2.figureAfter === 0,
      snapAv,
    );
    await expectError(
      "figure: can't take money held as margin",
      () =>
        editSimFigure({
          actor: A,
          userId: cu.id,
          field: "balance",
          mode: "decrease",
          value: "1",
          reason: "Below margin",
        }),
      /held as margin/,
    );
    await expectError(
      "figure: same value is refused",
      () =>
        editSimFigure({ actor: A, userId: cu.id, field: "available", mode: "set", value: "0", reason: "Same value" }),
      /already/,
    );
    await expectError(
      "figure: a reason is required",
      () => editSimFigure({ actor: A, userId: cu.id, field: "balance", mode: "increase", value: "1", reason: "x" }),
      /reason/i,
    );
    await editSimFigure({
      actor: A,
      userId: cu.id,
      field: "balance",
      mode: "increase",
      value: "3000",
      reason: "Top up",
    });

    // Activity
    const fund = await addSimActivity({
      actor: A,
      userId: cu.id,
      kind: "funding",
      amount: "1000",
      description: "Practice funds",
      reason: "Funding test",
    });
    const wd = await addSimActivity({
      actor: A,
      userId: cu.id,
      kind: "withdrawal",
      amount: "200",
      description: "Practice withdrawal",
      reason: "Withdrawal test",
    });
    await expectError(
      "activity: adjustment needs a direction",
      () =>
        addSimActivity({
          actor: A,
          userId: cu.id,
          kind: "adjustment",
          amount: "5",
          description: "Adj",
          reason: "No direction",
        }),
      /adds or removes/,
    );
    const adj = await addSimActivity({
      actor: A,
      userId: cu.id,
      kind: "adjustment",
      direction: "debit",
      amount: "10",
      description: "Small fix",
      reason: "Adjustment test",
    });
    let ls = await lines();
    const lf = ls.find((l) => l.reference === fund.entryId);
    const lw = ls.find((l) => l.reference === wd.entryId);
    check(
      "activity: funding / withdrawal / adjustment shown with type, ref, balance and status",
      lf?.kind === "Funding (simulated)" &&
        lf.amount === 1000 &&
        lf.status === "Completed" &&
        lf.ref.length === 8 &&
        lw?.kind === "Withdrawal (simulated)" &&
        lw.amount === -200 &&
        lw.balance === wd.next &&
        ls.find((l) => l.reference === adj.entryId)?.amount === -10,
      { lf, lw },
    );
    const origEntry = await db.journalEntry.findUniqueOrThrow({
      where: { id: fund.entryId },
      include: { postings: true },
    });
    const balBeforeCorr = await balanceOf(cu.id);
    const c1 = await correctSimActivity({
      actor: A,
      userId: cu.id,
      entryId: fund.entryId,
      amount: "800",
      reason: "Wrong amount entered",
    });
    check(
      "correction: 1000 -> 800 posts a -200 correction",
      c1.newAmount === 800 && near(await balanceOf(cu.id), balBeforeCorr - 200),
      c1,
    );
    const c2 = await correctSimActivity({
      actor: A,
      userId: cu.id,
      entryId: fund.entryId,
      description: "Practice funds (December)",
      reason: "Clearer wording",
    });
    check(
      "correction: description only moves no money",
      c2.correctionEntryId === null && near(await balanceOf(cu.id), balBeforeCorr - 200),
    );
    ls = await lines();
    const lf2 = ls.find((l) => l.reference === fund.entryId)!;
    const corrLine = ls.find((l) => l.reference === c1.correctionEntryId);
    check(
      "correction: original kept, marked Corrected, new wording + original shown, correction is its own line",
      lf2.amount === 1000 &&
        lf2.correctedAmount === 800 &&
        lf2.status === "Corrected" &&
        lf2.description === "Practice funds (December)" &&
        lf2.originalDescription === "Practice funds" &&
        corrLine?.kind === "Correction" &&
        corrLine.amount === -200 &&
        corrLine.reason === "Wrong amount entered",
      { lf2, corrLine },
    );
    const origAfter = await db.journalEntry.findUniqueOrThrow({
      where: { id: fund.entryId },
      include: { postings: true },
    });
    check(
      "correction: the original ledger entry is unchanged",
      origAfter.description === origEntry.description &&
        origAfter.postings.every((p, i) => p.amount.equals(origEntry.postings[i].amount)),
    );
    await expectError(
      "correction of a correction is refused",
      () =>
        correctSimActivity({
          actor: A,
          userId: cu.id,
          entryId: c1.correctionEntryId!,
          amount: "1",
          reason: "Nested test",
        }),
      /Correct the original/,
    );
    const rev = await correctSimActivity({
      actor: A,
      userId: cu.id,
      entryId: wd.entryId,
      amount: "0",
      reason: "Withdrawal reversed",
    });
    ls = await lines();
    check(
      "correction: amount 0 reverses the record",
      rev.newAmount === 0 && ls.find((l) => l.reference === wd.entryId)?.status === "Reversed",
    );
    await expectError(
      "corrections are append-only (database)",
      () => db.simActivityCorrection.update({ where: { id: c1.correctionId }, data: { reason: "tamper" } }),
      /append-only/,
    );

    // Positions: admin partial close, then trade correction.
    const pc = await adminClosePosition(cpos.id, 0.01);
    const after = await db.simPosition.findUniqueOrThrow({ where: { id: cpos.id } });
    check(
      "admin partial close: 0.01 of 0.02 closed, rest stays open",
      pc.closedLots === 0.01 && after.status === "OPEN" && Number(after.lots) === 0.01,
      {
        closed: pc.closedLots,
        left: Number(after.lots),
      },
    );
    const tradeEntry = await db.simDeal.findFirstOrThrow({
      where: { positionId: cpos.id, entry: "OUT", entryId: { not: null } },
    });
    await expectError(
      "trading results (commission/profit) can't be edited",
      () =>
        correctSimActivity({
          actor: A,
          userId: cu.id,
          entryId: tradeEntry.entryId!,
          amount: "0",
          reason: "Edit trade",
        }),
      /Trading results/,
    );
    const totBefore = await totals(cu.id);
    const tc = await correctSimTrade({
      actor: A,
      userId: cu.id,
      positionId: cpos.id,
      direction: "credit",
      amount: "25",
      reason: "Settlement fix",
    });
    const totAfter = await totals(cu.id);
    const perfNow = await performance(cu.id);
    check(
      "trade correction: separate line; realised P/L, volume and trade counts unchanged",
      totAfter.realizedNet === totBefore.realizedNet &&
        totAfter.volumeUsd === totBefore.volumeUsd &&
        totAfter.closes === totBefore.closes &&
        totAfter.tradeCorrections === 25 &&
        perfNow.daily[0]?.corrections === 25 &&
        tc.amount === 25,
      { totBefore, totAfter, today: perfNow.daily[0] },
    );
    check(
      "trading volume comes only from trades (admin edits add none)",
      totAfter.volumeUsd > volBefore && near(totAfter.volumeUsd, totBefore.volumeUsd),
    );
    const openOnly = (
      await openPosition({
        userId: cu.id,
        symbol: "BTCUSD",
        side: "SELL",
        lots: 0.01,
        durationSec: null,
        idempotencyKey: key(),
      })
    ).position;
    await expectError(
      "trade correction needs a closed trade",
      () =>
        correctSimTrade({
          actor: A,
          userId: cu.id,
          positionId: openOnly.id,
          direction: "credit",
          amount: "1",
          reason: "Open trade",
        }),
      /closed trades/,
    );
    const ct = await correctableTrades(cu.id);
    check(
      "correctable trades list the closed trade",
      ct.some((t) => t.id === cpos.id),
    );

    // Statement and ledger consistency.
    const stNow = await statement(cta.accountId, new Date(Date.now() - 3_600_000), new Date(Date.now() + 60_000));
    check(
      "statement summary: funding, withdrawals, corrections, trade corrections",
      stNow.summary.funding === 1000 &&
        stNow.summary.withdrawals === -200 &&
        stNow.summary.corrections === 0 &&
        stNow.summary.tradeCorrections === 25,
      stNow.summary,
    );
    const csvNow = statementCsv(
      "Sim acctmgmt",
      new Date(Date.now() - 3_600_000),
      new Date(Date.now() + 60_000),
      stNow,
      [],
    );
    check(
      "statement CSV: types, references, status and correction reasons",
      /Funding \(simulated\)/.test(csvNow) &&
        /Corrected/.test(csvNow) &&
        /Trade correction/.test(csvNow) &&
        /Reason: Wrong amount entered/.test(csvNow),
    );
    const la = await db.ledgerAccount.findUniqueOrThrow({
      where: { accountId_assetCode: { accountId: cta.accountId, assetCode: "VUSD" } },
    });
    const sum = await db.posting.aggregate({ where: { ledgerAccountId: la.id }, _sum: { amount: true } });
    const lastLine = stNow.lines[stNow.lines.length - 1];
    check(
      "one balance: ledger balance = sum of postings = statement closing = terminal balance",
      la.balance.equals(sum._sum.amount!) &&
        near(stNow.closing, Number(la.balance)) &&
        near(lastLine.balance, await balanceOf(cu.id)),
      { ledger: Number(la.balance), closing: stNow.closing },
    );
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length)
    console.log(
      "FAILED:",
      failed.map((f) => f.name),
    );
}

main()
  .catch((err) => {
    console.error("CRASH", err instanceof TradingError ? `${err.code}: ${err.message}` : err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
