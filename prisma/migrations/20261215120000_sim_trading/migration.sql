-- Simulated trading terminal: instruments, simulated trading accounts, positions,
-- pending orders, deals (append-only), alerts, favourites, market-data cache and
-- job heartbeats. Every balance involved is SIMULATED (VUSD in a SIMULATED account).

-- CreateEnum
CREATE TYPE "InstrumentCategory" AS ENUM ('FOREX', 'METAL', 'CRYPTO', 'STOCK', 'INDEX');

-- CreateEnum
CREATE TYPE "MarketDataProvider" AS ENUM ('BINANCE', 'TWELVE_DATA');

-- CreateEnum
CREATE TYPE "TradingAccountStatus" AS ENUM ('ENABLED', 'CLOSE_ONLY', 'DISABLED');

-- CreateEnum
CREATE TYPE "PositionStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "SimOrderType" AS ENUM ('BUY_LIMIT', 'SELL_LIMIT', 'BUY_STOP', 'SELL_STOP');

-- CreateEnum
CREATE TYPE "SimOrderStatus" AS ENUM ('PENDING', 'FILLED', 'CANCELLED', 'EXPIRED', 'REJECTED');

-- CreateEnum
CREATE TYPE "DealEntry" AS ENUM ('IN', 'OUT');

-- CreateEnum
CREATE TYPE "CloseReason" AS ENUM ('MANUAL', 'STOP_LOSS', 'TAKE_PROFIT', 'TRAILING_STOP', 'EXPIRY', 'STOP_OUT');

-- AlterEnum
ALTER TYPE "AssetType" ADD VALUE 'VIRTUAL';

-- AlterEnum
ALTER TYPE "AccountType" ADD VALUE 'SIMULATED';

-- AlterEnum
ALTER TYPE "EntryType" ADD VALUE 'SIM_TRADE';

-- CreateTable
CREATE TABLE "instruments" (
    "symbol" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" "InstrumentCategory" NOT NULL,
    "provider" "MarketDataProvider" NOT NULL,
    "provider_symbol" TEXT NOT NULL,
    "quote_currency" TEXT NOT NULL,
    "digits" INTEGER NOT NULL,
    "contract_size" DECIMAL(38,8) NOT NULL,
    "min_lots" DECIMAL(38,8) NOT NULL DEFAULT 0.01,
    "max_lots" DECIMAL(38,8) NOT NULL DEFAULT 50,
    "lot_step" DECIMAL(38,8) NOT NULL DEFAULT 0.01,
    "spread_points" INTEGER NOT NULL DEFAULT 0,
    "commission_per_lot" DECIMAL(38,8) NOT NULL DEFAULT 0,
    "leverage" INTEGER NOT NULL DEFAULT 100,
    "max_quote_age_sec" INTEGER NOT NULL DEFAULT 60,
    "delayed_feed" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "trading_enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "instruments_pkey" PRIMARY KEY ("symbol")
);

-- CreateTable
CREATE TABLE "trading_accounts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "status" "TradingAccountStatus" NOT NULL DEFAULT 'ENABLED',
    "margin_call_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "trading_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sim_positions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "trading_account_id" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "side" "OrderSide" NOT NULL,
    "lots" DECIMAL(38,8) NOT NULL,
    "initial_lots" DECIMAL(38,8) NOT NULL,
    "contract_size" DECIMAL(38,8) NOT NULL,
    "open_price" DECIMAL(38,10) NOT NULL,
    "margin_usd" DECIMAL(38,8) NOT NULL,
    "commission_usd" DECIMAL(38,8) NOT NULL DEFAULT 0,
    "stop_loss" DECIMAL(38,10),
    "take_profit" DECIMAL(38,10),
    "trailing_points" INTEGER,
    "expires_at" TIMESTAMP(3),
    "status" "PositionStatus" NOT NULL DEFAULT 'OPEN',
    "realized_pnl" DECIMAL(38,8) NOT NULL DEFAULT 0,
    "close_price" DECIMAL(38,10),
    "close_reason" "CloseReason",
    "last_price" DECIMAL(38,10),
    "last_checked_at" TIMESTAMP(3),
    "order_id" TEXT,
    "idempotency_key" TEXT,
    "opened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMP(3),

    CONSTRAINT "sim_positions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sim_orders" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "trading_account_id" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "type" "SimOrderType" NOT NULL,
    "lots" DECIMAL(38,8) NOT NULL,
    "price" DECIMAL(38,10) NOT NULL,
    "stop_loss" DECIMAL(38,10),
    "take_profit" DECIMAL(38,10),
    "trailing_points" INTEGER,
    "duration_sec" INTEGER,
    "expires_at" TIMESTAMP(3),
    "status" "SimOrderStatus" NOT NULL DEFAULT 'PENDING',
    "fill_price" DECIMAL(38,10),
    "note" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "done_at" TIMESTAMP(3),

    CONSTRAINT "sim_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sim_deals" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "trading_account_id" TEXT NOT NULL,
    "position_id" TEXT NOT NULL,
    "order_id" TEXT,
    "symbol" TEXT NOT NULL,
    "side" "OrderSide" NOT NULL,
    "entry" "DealEntry" NOT NULL,
    "lots" DECIMAL(38,8) NOT NULL,
    "price" DECIMAL(38,10) NOT NULL,
    "rate_usd" DECIMAL(38,10) NOT NULL,
    "notional_usd" DECIMAL(38,8) NOT NULL,
    "commission_usd" DECIMAL(38,8) NOT NULL DEFAULT 0,
    "profit_usd" DECIMAL(38,8) NOT NULL DEFAULT 0,
    "reason" "CloseReason",
    "entry_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sim_deals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trading_alerts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "direction" "AlertDirection" NOT NULL,
    "price" DECIMAL(38,10) NOT NULL,
    "status" "AlertStatus" NOT NULL DEFAULT 'ACTIVE',
    "triggered_at" TIMESTAMP(3),
    "triggered_price" DECIMAL(38,10),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trading_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "instrument_favorites" (
    "user_id" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "instrument_favorites_pkey" PRIMARY KEY ("user_id","symbol")
);

-- CreateTable
CREATE TABLE "market_cache" (
    "key" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "fetched_at" TIMESTAMP(3) NOT NULL,
    "error" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "market_cache_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "system_heartbeats" (
    "key" TEXT NOT NULL,
    "last_run_at" TIMESTAMP(3),
    "last_ok_at" TIMESTAMP(3),
    "claimed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_error" TEXT,
    "details" JSONB,

    CONSTRAINT "system_heartbeats_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "trading_accounts_user_id_key" ON "trading_accounts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "trading_accounts_account_id_key" ON "trading_accounts"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "sim_positions_order_id_key" ON "sim_positions"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "sim_positions_idempotency_key_key" ON "sim_positions"("idempotency_key");

-- CreateIndex
CREATE INDEX "sim_positions_status_symbol_idx" ON "sim_positions"("status", "symbol");

-- CreateIndex
CREATE INDEX "sim_positions_user_id_status_idx" ON "sim_positions"("user_id", "status");

-- CreateIndex
CREATE INDEX "sim_positions_trading_account_id_status_idx" ON "sim_positions"("trading_account_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "sim_orders_idempotency_key_key" ON "sim_orders"("idempotency_key");

-- CreateIndex
CREATE INDEX "sim_orders_status_symbol_idx" ON "sim_orders"("status", "symbol");

-- CreateIndex
CREATE INDEX "sim_orders_user_id_created_at_idx" ON "sim_orders"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "sim_deals_user_id_created_at_idx" ON "sim_deals"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "sim_deals_position_id_idx" ON "sim_deals"("position_id");

-- CreateIndex
CREATE INDEX "sim_deals_created_at_idx" ON "sim_deals"("created_at" DESC);

-- CreateIndex
CREATE INDEX "trading_alerts_status_symbol_idx" ON "trading_alerts"("status", "symbol");

-- CreateIndex
CREATE INDEX "trading_alerts_user_id_idx" ON "trading_alerts"("user_id");

-- AddForeignKey
ALTER TABLE "trading_accounts" ADD CONSTRAINT "trading_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trading_accounts" ADD CONSTRAINT "trading_accounts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sim_positions" ADD CONSTRAINT "sim_positions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sim_positions" ADD CONSTRAINT "sim_positions_trading_account_id_fkey" FOREIGN KEY ("trading_account_id") REFERENCES "trading_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sim_positions" ADD CONSTRAINT "sim_positions_symbol_fkey" FOREIGN KEY ("symbol") REFERENCES "instruments"("symbol") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sim_orders" ADD CONSTRAINT "sim_orders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sim_orders" ADD CONSTRAINT "sim_orders_trading_account_id_fkey" FOREIGN KEY ("trading_account_id") REFERENCES "trading_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sim_orders" ADD CONSTRAINT "sim_orders_symbol_fkey" FOREIGN KEY ("symbol") REFERENCES "instruments"("symbol") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sim_deals" ADD CONSTRAINT "sim_deals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sim_deals" ADD CONSTRAINT "sim_deals_trading_account_id_fkey" FOREIGN KEY ("trading_account_id") REFERENCES "trading_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sim_deals" ADD CONSTRAINT "sim_deals_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "sim_positions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sim_deals" ADD CONSTRAINT "sim_deals_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "sim_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sim_deals" ADD CONSTRAINT "sim_deals_symbol_fkey" FOREIGN KEY ("symbol") REFERENCES "instruments"("symbol") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trading_alerts" ADD CONSTRAINT "trading_alerts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trading_alerts" ADD CONSTRAINT "trading_alerts_symbol_fkey" FOREIGN KEY ("symbol") REFERENCES "instruments"("symbol") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "instrument_favorites" ADD CONSTRAINT "instrument_favorites_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "instrument_favorites" ADD CONSTRAINT "instrument_favorites_symbol_fkey" FOREIGN KEY ("symbol") REFERENCES "instruments"("symbol") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Integrity rules enforced by the database itself
-- ---------------------------------------------------------------------------

ALTER TABLE "sim_positions"
  ADD CONSTRAINT "sim_positions_lots_valid" CHECK ("lots" >= 0 AND "initial_lots" > 0 AND "lots" <= "initial_lots"),
  ADD CONSTRAINT "sim_positions_prices_positive" CHECK ("open_price" > 0 AND ("stop_loss" IS NULL OR "stop_loss" > 0) AND ("take_profit" IS NULL OR "take_profit" > 0)),
  ADD CONSTRAINT "sim_positions_margin_non_negative" CHECK ("margin_usd" >= 0 AND "commission_usd" >= 0),
  ADD CONSTRAINT "sim_positions_closed_consistent" CHECK (("status" = 'OPEN' AND "closed_at" IS NULL) OR ("status" = 'CLOSED' AND "closed_at" IS NOT NULL AND "lots" = 0));

ALTER TABLE "sim_orders"
  ADD CONSTRAINT "sim_orders_values_positive" CHECK ("lots" > 0 AND "price" > 0);

ALTER TABLE "sim_deals"
  ADD CONSTRAINT "sim_deals_values_positive" CHECK ("lots" > 0 AND "price" > 0 AND "rate_usd" > 0 AND "commission_usd" >= 0);

ALTER TABLE "instruments"
  ADD CONSTRAINT "instruments_spec_valid" CHECK ("contract_size" > 0 AND "min_lots" > 0 AND "max_lots" >= "min_lots" AND "lot_step" > 0 AND "leverage" >= 1 AND "spread_points" >= 0 AND "commission_per_lot" >= 0 AND "max_quote_age_sec" > 0 AND "digits" BETWEEN 0 AND 10);

-- Deals are the immutable execution record.
CREATE TRIGGER "sim_deals_append_only" BEFORE UPDATE OR DELETE ON "sim_deals"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- A closed position is final: no edits, no deletes.
CREATE FUNCTION guard_closed_position() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'CLOSED' THEN
    RAISE EXCEPTION 'closed position % is final', OLD."id";
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'positions cannot be deleted';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "sim_positions_guard" BEFORE UPDATE OR DELETE ON "sim_positions"
  FOR EACH ROW EXECUTE FUNCTION guard_closed_position();

-- Same default as every other table (see 20261002120000_enable_rls_public).
ALTER TABLE "instruments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "trading_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sim_positions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sim_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sim_deals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "trading_alerts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "instrument_favorites" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "market_cache" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "system_heartbeats" ENABLE ROW LEVEL SECURITY;
