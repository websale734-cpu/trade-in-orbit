-- Admin -> Account management: corrections to a customer's SIMULATED account activity.
-- Append-only: the corrected journal entry is never changed; an amount correction posts
-- a separate ledger entry for the difference.
-- CreateTable
CREATE TABLE "sim_activity_corrections" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "entry_id" TEXT NOT NULL,
    "correction_entry_id" TEXT,
    "previous_description" TEXT NOT NULL,
    "new_description" TEXT NOT NULL,
    "previous_amount" DECIMAL(38,8) NOT NULL,
    "new_amount" DECIMAL(38,8) NOT NULL,
    "reason" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sim_activity_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sim_activity_corrections_correction_entry_id_key" ON "sim_activity_corrections"("correction_entry_id");

-- CreateIndex
CREATE INDEX "sim_activity_corrections_entry_id_idx" ON "sim_activity_corrections"("entry_id");

-- CreateIndex
CREATE INDEX "sim_activity_corrections_user_id_created_at_idx" ON "sim_activity_corrections"("user_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "sim_activity_corrections" ADD CONSTRAINT "sim_activity_corrections_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sim_activity_corrections" ADD CONSTRAINT "sim_activity_corrections_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sim_activity_corrections" ADD CONSTRAINT "sim_activity_corrections_correction_entry_id_fkey" FOREIGN KEY ("correction_entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sim_activity_corrections" ADD CONSTRAINT "sim_activity_corrections_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- History of corrections can't be edited or deleted.
CREATE TRIGGER "sim_activity_corrections_append_only" BEFORE UPDATE OR DELETE ON "sim_activity_corrections"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
