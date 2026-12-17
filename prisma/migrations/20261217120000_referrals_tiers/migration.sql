-- Referral program, account tiers and the monthly referral leaderboard.
-- Bonuses are trading-fee discounts only; nothing here touches balances or the money ledger.

-- CreateEnum
CREATE TYPE "ReferralStatus" AS ENUM ('PENDING', 'QUALIFIED', 'BLOCKED');

-- CreateEnum
CREATE TYPE "FeeDiscountKind" AS ENUM ('REFERRAL_WELCOME', 'REFERRAL_REWARD', 'LEADERBOARD_PRIZE');

-- CreateEnum
CREATE TYPE "TierChangeSource" AS ENUM ('AUTO', 'OVERRIDE', 'OVERRIDE_CLEARED', 'REQUEST_APPROVED');

-- CreateEnum
CREATE TYPE "TierRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'DECLINED');

-- AlterTable
ALTER TABLE "admin_audit_logs" ALTER COLUMN "actor_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "deposits" ADD COLUMN     "usd_value" DECIMAL(38,2);

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "leaderboard_opt_out" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "profile_show_join_date" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "profile_show_referral_count" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "tier_celebrated" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "tier_emailed" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "tier_override" INTEGER,
ADD COLUMN     "tier_override_reason" TEXT;

-- CreateTable
CREATE TABLE "referrals" (
    "id" TEXT NOT NULL,
    "referrer_id" TEXT NOT NULL,
    "referee_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "status" "ReferralStatus" NOT NULL DEFAULT 'PENDING',
    "blocked_reason" TEXT,
    "kyc_approved_at" TIMESTAMP(3),
    "first_deposit_at" TIMESTAMP(3),
    "qualified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "referrals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_discount_grants" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "kind" "FeeDiscountKind" NOT NULL,
    "pct" INTEGER NOT NULL,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "description" TEXT NOT NULL,
    "referral_id" TEXT,
    "month" TEXT,
    "rank" INTEGER,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fee_discount_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tier_changes" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "from_level" INTEGER NOT NULL,
    "to_level" INTEGER NOT NULL,
    "source" "TierChangeSource" NOT NULL,
    "reason" TEXT,
    "actor_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tier_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tier_requests" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "requested_level" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" "TierRequestStatus" NOT NULL DEFAULT 'PENDING',
    "decision_note" TEXT,
    "decided_by_id" TEXT,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tier_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leaderboard_months" (
    "month" TEXT NOT NULL,
    "finalized_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leaderboard_months_pkey" PRIMARY KEY ("month")
);

-- CreateTable
CREATE TABLE "leaderboard_winners" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "user_id" TEXT NOT NULL,
    "referrals" INTEGER NOT NULL,
    "prize_pct" INTEGER,
    "prize_days" INTEGER,
    "grant_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leaderboard_winners_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leaderboard_disqualifications" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leaderboard_disqualifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_devices" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "device_hash" TEXT NOT NULL,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_devices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "referrals_referee_id_key" ON "referrals"("referee_id");

-- CreateIndex
CREATE INDEX "referrals_referrer_id_created_at_idx" ON "referrals"("referrer_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "referrals_status_qualified_at_idx" ON "referrals"("status", "qualified_at");

-- CreateIndex
CREATE UNIQUE INDEX "fee_discount_grants_idempotency_key_key" ON "fee_discount_grants"("idempotency_key");

-- CreateIndex
CREATE INDEX "fee_discount_grants_user_id_ends_at_idx" ON "fee_discount_grants"("user_id", "ends_at");

-- CreateIndex
CREATE INDEX "tier_changes_user_id_created_at_idx" ON "tier_changes"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "tier_requests_status_created_at_idx" ON "tier_requests"("status", "created_at");

-- CreateIndex
CREATE INDEX "tier_requests_user_id_created_at_idx" ON "tier_requests"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "leaderboard_winners_user_id_idx" ON "leaderboard_winners"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "leaderboard_winners_month_rank_key" ON "leaderboard_winners"("month", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "leaderboard_disqualifications_month_user_id_key" ON "leaderboard_disqualifications"("month", "user_id");

-- CreateIndex
CREATE INDEX "user_devices_device_hash_idx" ON "user_devices"("device_hash");

-- CreateIndex
CREATE UNIQUE INDEX "user_devices_user_id_device_hash_key" ON "user_devices"("user_id", "device_hash");

-- AddForeignKey
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_referrer_id_fkey" FOREIGN KEY ("referrer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_referee_id_fkey" FOREIGN KEY ("referee_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_discount_grants" ADD CONSTRAINT "fee_discount_grants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tier_changes" ADD CONSTRAINT "tier_changes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tier_requests" ADD CONSTRAINT "tier_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leaderboard_winners" ADD CONSTRAINT "leaderboard_winners_month_fkey" FOREIGN KEY ("month") REFERENCES "leaderboard_months"("month") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leaderboard_winners" ADD CONSTRAINT "leaderboard_winners_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leaderboard_disqualifications" ADD CONSTRAINT "leaderboard_disqualifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_devices" ADD CONSTRAINT "user_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Sanity limits.
ALTER TABLE "fee_discount_grants" ADD CONSTRAINT "fee_discount_grants_pct_check" CHECK ("pct" BETWEEN 1 AND 100 AND "ends_at" > "starts_at");
ALTER TABLE "tier_changes" ADD CONSTRAINT "tier_changes_level_check" CHECK ("from_level" BETWEEN 0 AND 3 AND "to_level" BETWEEN 0 AND 3);
ALTER TABLE "users" ADD CONSTRAINT "users_tier_override_check" CHECK ("tier_override" IS NULL OR "tier_override" BETWEEN 0 AND 3);
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_not_self_check" CHECK ("referrer_id" <> "referee_id");

-- Bonus grants, tier history and leaderboard results are append-only.
CREATE TRIGGER "fee_discount_grants_append_only" BEFORE UPDATE OR DELETE ON "fee_discount_grants" FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "tier_changes_append_only" BEFORE UPDATE OR DELETE ON "tier_changes" FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "leaderboard_months_append_only" BEFORE UPDATE OR DELETE ON "leaderboard_months" FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "leaderboard_winners_append_only" BEFORE UPDATE OR DELETE ON "leaderboard_winners" FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "leaderboard_disqualifications_append_only" BEFORE UPDATE OR DELETE ON "leaderboard_disqualifications" FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- The referrer can't be changed once set.
CREATE OR REPLACE FUNCTION referrals_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'referrals are permanent'; END IF;
  IF NEW.referrer_id <> OLD.referrer_id OR NEW.referee_id <> OLD.referee_id OR NEW.code <> OLD.code THEN
    RAISE EXCEPTION 'a referral can''t be changed after sign-up';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "referrals_guard" BEFORE UPDATE OR DELETE ON "referrals" FOR EACH ROW EXECUTE FUNCTION referrals_guard();

CREATE OR REPLACE FUNCTION users_referred_by_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.referred_by_id IS NOT NULL AND NEW.referred_by_id IS DISTINCT FROM OLD.referred_by_id THEN
    RAISE EXCEPTION 'the referrer can''t be changed after sign-up';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "users_referred_by_guard" BEFORE UPDATE OF "referred_by_id" ON "users" FOR EACH ROW EXECUTE FUNCTION users_referred_by_guard();

-- Every existing customer gets a referral code (8 characters, no look-alikes).
DO $$
DECLARE u record; c text; alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
BEGIN
  FOR u IN SELECT id FROM users WHERE referral_code IS NULL LOOP
    LOOP
      SELECT string_agg(substr(alphabet, 1 + floor(random() * 32)::int, 1), '') INTO c FROM generate_series(1, 8);
      BEGIN
        UPDATE users SET referral_code = c WHERE id = u.id;
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        -- collision: try another code
      END;
    END LOOP;
  END LOOP;
END $$;

-- Existing referrals (from the earlier referral links) get a row; their status
-- is worked out by the application from verification and approved deposits.
INSERT INTO "referrals" ("id", "referrer_id", "referee_id", "code", "status", "created_at", "updated_at")
SELECT 'ref_' || u.id, u.referred_by_id, u.id, COALESCE(r.referral_code, ''), 'PENDING', u.created_at, now()
FROM users u JOIN users r ON r.id = u.referred_by_id
WHERE u.referred_by_id IS NOT NULL AND u.referred_by_id <> u.id
ON CONFLICT DO NOTHING;

-- Fill in verification and first approved deposit for those existing referrals.
UPDATE "referrals" f SET
  "kyc_approved_at" = k.reviewed_at,
  "first_deposit_at" = d.first_at
FROM users u
LEFT JOIN LATERAL (SELECT max(reviewed_at) AS reviewed_at FROM kyc_submissions WHERE user_id = u.id AND status = 'APPROVED') k ON true
LEFT JOIN LATERAL (SELECT min(completed_at) AS first_at FROM deposits WHERE user_id = u.id AND status = 'COMPLETED') d ON true
WHERE f.referee_id = u.id;
UPDATE "referrals" SET "status" = 'QUALIFIED', "qualified_at" = GREATEST("kyc_approved_at", "first_deposit_at")
WHERE "kyc_approved_at" IS NOT NULL AND "first_deposit_at" IS NOT NULL;

ALTER TABLE "referrals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fee_discount_grants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tier_changes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tier_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leaderboard_months" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leaderboard_winners" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leaderboard_disqualifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_devices" ENABLE ROW LEVEL SECURITY;
