# Simulated trading terminal

A MetaTrader-style trading terminal inside the customer area (`/trading`), with an admin **Trading management** section (`/admin/trading`). **Everything is simulated:** customers trade simulated US dollars at real market prices. No real money is used, reserved or paid out, and nothing is sent to a broker.

## How it fits into the existing platform

| Piece                   | Where                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Simulated money         | Each customer gets one `SIMULATED` account (`accounts.type`) holding the `VUSD` asset (`assets.type = VIRTUAL`, disabled so it never appears in coin lists, prices, wallets or totals). It lives in the existing double-entry ledger, so the ledger triggers apply: balanced entries, append-only history, no negative balances. Created on first visit to the terminal or on the first admin credit. |
| Real money isolation    | Every real-money query excludes `DEMO` and `SIMULATED` accounts, and simulated money is a non-crypto asset. Real balances, history, statements, transfers and withdrawals never see it, and the terminal never touches real balances.                                                                                                                                                                 |
| Funding                 | Staff credit or debit the simulated balance from the customer's admin page (**Simulated trading** section). Each adjustment is a ledger `ADJUSTMENT` entry recording the previous balance, amount, new balance, internal reason, administrator and time, plus a `trading.adjust` audit-log row. Adjustments are never shown as trading results.                                                       |
| Trades                  | `sim_positions`, `sim_orders` (pending), `sim_deals` (every execution; append-only), with commission and profit/loss settled as `SIM_TRADE` ledger entries against the `SIM_COMMISSIONS` / `SIM_DEALER` system accounts. Closed positions are final (database trigger).                                                                                                                               |
| Market data (read-only) | `src/server/market-data/`: Binance for crypto (real-time, no key) and Twelve Data for forex, metals, US stocks and indices. Results are shared across server instances in `market_cache`; Twelve Data calls are budgeted per minute and per day (`rate_limits`).                                                                                                                                      |
| Engine                  | `src/server/sim/` (execution, background processing, reports, admin) and `src/lib/sim/` (pure formulas and trigger rules, unit-tested in `tests/unit/sim-trading.test.ts`).                                                                                                                                                                                                                           |

## Execution and settlement rules

These are shown to customers on **Trading terminal → Trading rules**.

- **Price.** Platform bid/ask = provider bid/ask widened by the instrument's spread, split evenly. A BUY opens at the ask and closes at the bid; a SELL the opposite way.
- **Freshness.** A quote is tradable only if it is younger than the instrument's _max price age_, the market is open, and the feed isn't flagged _delayed_. Otherwise it shows as Delayed, Market closed or No data, and no order executes on it.
- **Market orders** execute at the server's fresh price. They are refused if the price moved more than 0.5% against the price the customer confirmed. Every order carries an idempotency key, so a double submit executes once.
- **Margin** = notional ÷ leverage, fixed when the position opens. A trade needs free margin (equity − used margin) of at least margin + commission. Commission is per lot, charged at opening.
- **Stop loss / take profit.** A level that the price moves through fills at the level. A gap (the first price seen is already beyond the level) fills at that first price. If one 1-minute bar touches both levels, the stop loss counts first.
- **Trailing stop** follows the best price by its distance and only moves in the customer's favour.
- **Duration / expiry.** The position closes at the market price when its duration ends. A late check settles at the opening price of the expiry minute.
- **Pending orders.** Limit orders fill at their price or better. Stop orders fill at their price, or at the first price after a gap. A fill without enough free margin is rejected (and the customer is notified). Orders can expire.
- **Margin call / stop out** at the configured levels (default 100% / 50%). Stop out closes the biggest loser first, at live prices only.
- **Negative balance protection.** A loss larger than the balance settles at the balance; the uncapped figure is kept on the ledger entry.
- **Stale or missing data.** Nothing settles at an invalid price. Stop loss, take profit, expiry and pending orders wait until valid prices (or the missing 1-minute history) are available, then settle by the rules above. Manual closes need a live price.

## When the engine runs

`runEngine()` (`src/server/sim/processor.ts`) checks every open position and pending order, applies margin call and stop out, and triggers price alerts. Only one run executes at a time (it claims the `system_heartbeats` row). It runs:

1. after every terminal poll (`/api/trading/live`, about every 2.5 s while a customer has the terminal open), at most once every 2 s;
2. from the cron job `/api/cron/process` (daily on Vercel Hobby);
3. on demand from **Admin → Trading → Overview → Run engine now**.

Because a late run replays the provider's 1-minute history since each position's last check, results don't depend on run timing. For prompt notifications and stop outs while nobody has the terminal open, call `/api/cron/process` every minute from an external scheduler (for example cron-job.org or GitHub Actions) with `Authorization: Bearer $CRON_SECRET`.

## Configuration

**Environment**

| Variable                     | Purpose                                                                                                                                                                                              |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TWELVEDATA_API_KEY`         | Twelve Data key for forex, metals, stocks and indices. Optional: the platform launches crypto only, with those instruments hidden. After adding the key, show them in Admin → Trading → Instruments. |
| `TWELVEDATA_CREDITS_PER_MIN` | Credits per minute your plan allows (default 8, the free plan). Every symbol refreshed costs one credit. Raise this on a paid plan.                                                                  |
| `TWELVEDATA_CREDITS_PER_DAY` | Daily credit allowance (default 800, the free plan).                                                                                                                                                 |

On the free plan, only a few symbols can be refreshed per minute. The instrument on screen and instruments with open positions are refreshed first; the rest of the market watch updates slowly and shows as Delayed until refreshed. A paid plan (about 55+ credits per minute) keeps every instrument live. If your plan only delivers an instrument delayed (for example some indices), tick **Delayed feed** on that instrument so it is labelled honestly and is view-only.

**Admin → Trading**

- **Instruments:** shown/hidden, trading on/off, provider symbol, digits, contract size, lot limits and step, spread (points), commission per lot, leverage, max price age, delayed feed.
- **Settings:** master switch for new trades, chart timeframes, trade durations, "until closed" option, min/max trade size (notional), max open positions and pending orders, margin call and stop-out levels, and switches for pending orders, trailing stops and partial closing.
- **Per customer** (user page → Simulated trading): trading permission (Enabled / Close only / Disabled), and simulated balance credits and debits.
- **Admin → Account management** (`/admin/trading-accounts`, admins only: `trading.manage`, changes need `trading.adjust`): every customer's demo and live accounts in one place, and everything on the customer's **Account & Statements** page.
  - _Demo accounts list_: balance, equity, floating P/L, used and free margin and margin level, refreshed every 3 seconds at market prices. Search by name, email, customer ID or trading account ID.
  - _Customer page_, one section per part of the customer's page:
    - **Account figures**: the same eight figures, live, each with its own control. _Balance, equity, available funds and free margin_: set to a value, or increase / decrease by an amount. Each is reached by crediting or debiting the balance by the difference (one ledger entry, labelled as a credit or debit by Trade In Orbit, never as trading profit). Equity and free margin include floating P/L at live prices, so they keep moving with the market afterwards. The balance can't go below the margin held by open positions. _Used margin and unrealised P/L_ change by closing or partly closing positions at the market price. _Realised P/L_: **trade correction**, a separate entry linked to a closed trade and shown next to (not inside) the trading result. _Trading volume_ and trade counts come only from executed trades.
    - **Positions**: close all or part of a position at the market price (reason ADMIN, "Closed by Trade In Orbit"; the customer is notified). Trading permission.
    - **Trading performance**: daily / weekly / monthly results, completed trades, volume and commission, as the customer sees them, with trade corrections in their own column.
    - **Account activity & statements**: the customer's activity for any date range with opening and closing balance and totals by type, plus the same CSV statement the customer downloads. **Add activity** (credit, debit, simulated funding, simulated withdrawal, adjustment) with a customer-visible description and an internal reason. **Edit** an administrative record: an amount correction posts the difference as its own "Correction" line; a description correction changes the wording shown. The original record is never changed: it is marked _Corrected_ (or _Reversed_ when corrected to 0), and the original wording and the reason stay visible to the customer and on statements (`sim_activity_corrections`, append-only). Trading results (profit, loss, commission) can't be edited. Records carry the time they were made and can't be backdated.
    - **Audit log**: every action on this customer's trading account with administrator, date and time, previous → new value and reason.
  - The customer's Account & Statements page checks for changes every 3 seconds while open (`/api/trading/account-version`) and re-renders when something changed, so admin changes appear without a manual refresh; the terminal picks them up on its next 2.5-second poll.
  - _Live accounts_: the customer's real-money accounts (crypto wallets, no leverage, so no equity or margin), read-only from the ledger. Real balances change only through recorded transactions; corrections use the audited ledger adjustment on the customer's user page.

**Permissions:** `trading.view` (Support, Compliance, Admin, Super admin) sees everything; `trading.manage` and `trading.adjust` (Admin, Super admin) change settings, instruments, permissions and balances. Every change is in the audit log (`trading.*` actions).

Staff can't set trade prices or outcomes. Positions only settle through the engine at market prices.

## Going live

1. Apply the migrations to production: `npm run db:deploy` with the production connection strings (`20261215120000_sim_trading` and `20261215120001_sim_trading_data` create the trading tables, the VUSD asset and the default instrument list; later ones add the admin close reason and activity corrections).
2. Crypto only needs nothing more. To add forex, metals, stocks and indices later: add `TWELVEDATA_API_KEY` (and the credit limits for your plan) in Vercel → Environment Variables, redeploy, then switch those instruments to "Shown" in Admin → Trading → Instruments.
3. In **Admin → Trading → Instruments**, review spreads, commissions and leverage, and switch off any instrument your data plan doesn't cover.
4. Optionally schedule `/api/cron/process` every minute (see above).

## Testing

- Unit tests (formulas and trigger rules): `npm test`.
- Integration test of the whole engine (balances, execution, partial close, stop loss / take profit / expiry including late catch-up, trailing stop, pending orders, stop out, negative balance protection, permissions, stale data, crypto-only visibility, reports, isolation of real money, database immutability) plus **concurrency races** on one account: simultaneous opens competing for margin, double and partial closes, admin debits, engine runs against a manual close, cancel against fill, and duplicate submissions. The races need a real Postgres server (PGlite serialises connections).

  It writes test customers and trades that can't be deleted, so it only runs against a local database or a **development** database you name explicitly (`SIM_TEST_ALLOW_DB` must appear in `DATABASE_URL`). Never point it at production.

  ```bash
  # Development Supabase project (variables from .env.local; no Twelve Data key = crypto only):
  DATABASE_URL="<dev pooled URL>" SESSION_SECRET=... DATA_ENCRYPTION_KEY=... \
  SIM_TEST_ALLOW_DB=<dev project ref> \
  npx tsx --require ./tests/server-only-hook.cjs tests/sim.integration.ts
  ```

## Backup and recovery

Trading data lives in the same Postgres database as the rest of the platform, so it is covered by the same backups:

- **Supabase:** daily backups are included on paid plans, and Point-in-Time Recovery is an add-on. The free plan has no downloadable backups, so on the free plan take your own.
- **Logical dumps:** run `pg_dump` regularly (for example nightly) against the direct connection string, and store the dumps encrypted off-site. The trading tables are `instruments`, `trading_accounts`, `sim_positions`, `sim_orders`, `sim_deals`, `trading_alerts`, `instrument_favorites`, together with `accounts`, `ledger_accounts`, `journal_entries`, `postings` and `admin_audit_logs`.
- **Restores:** restore into a new project first, check it (the integration test can run against a disposable copy), then switch over. The ledger's balancing triggers and the append-only deals table make a partially restored or tampered history fail loudly rather than silently.
