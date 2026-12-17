import { requirePermission } from "@/server/admin/rbac";
import { tierSettings } from "@/server/tiers";
import { ActionForm } from "@/components/admin/action-form";
import { adminButton, adminInput } from "@/components/admin/styles";
import { TierBadge } from "@/components/tiers/tier-badge";
import { cn } from "@/lib/utils";
import { saveProgram, saveTier } from "../actions";

export const metadata = { title: "Tiers & program" };

function Input({
  label,
  hint,
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1 block text-xs text-muted">{label}</span>
      <input className={adminInput} {...props} />
      {hint && <span className="mt-1 block text-xs text-subtle">{hint}</span>}
    </label>
  );
}

/** Every tier name, threshold, discount, text and term, and the program settings. */
export default async function TierSettingsPage() {
  await requirePermission("referrals.manage");
  const cfg = await tierSettings();
  const prizes = Array.from({ length: 10 }, (_, i) => cfg.leaderboard.prizes[i] ?? null);

  return (
    <div className="space-y-5">
      <section className="glass rounded-2xl p-5">
        <ActionForm action={saveProgram}>
          <h2 className="font-semibold">Referral program and leaderboard</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="referralEnabled" defaultChecked={cfg.referral.enabled} className="h-4 w-4" />
                Referral program on (sign-ups can use codes; bonuses are granted)
              </label>
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="Welcome discount lasts (days)"
                  name="welcomeDays"
                  defaultValue={cfg.referral.welcomeDays}
                  inputMode="numeric"
                />
                <Input
                  label="Referrer reward lasts (days)"
                  name="rewardDays"
                  defaultValue={cfg.referral.rewardDays}
                  inputMode="numeric"
                />
              </div>
              <p className="text-xs text-subtle">
                The discount percentages depend on the referrer&apos;s tier (set per tier below). Discounts never stack:
                the customer gets their single best one.
              </p>
            </div>
            <div className="space-y-3">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="leaderboardEnabled"
                  defaultChecked={cfg.leaderboard.enabled}
                  className="h-4 w-4"
                />
                Monthly referral leaderboard on (dashboard banner, page and prizes)
              </label>
              <p className="text-xs text-muted">
                Monthly prizes: % off trading fees for a number of days. Leave a row empty to stop there.
              </p>
              <div className="grid grid-cols-[auto_1fr_1fr] items-center gap-x-3 gap-y-2" data-testid="prize-rows">
                {prizes.map((p, i) => (
                  <div key={i} className="contents">
                    <span className="tabular text-sm font-semibold">#{i + 1}</span>
                    <input
                      name={`prizePct${i + 1}`}
                      defaultValue={p?.pct ?? ""}
                      placeholder="% off"
                      inputMode="numeric"
                      aria-label={`Prize #${i + 1} discount %`}
                      className={cn(adminInput, "h-9")}
                    />
                    <input
                      name={`prizeDays${i + 1}`}
                      defaultValue={p?.days ?? ""}
                      placeholder="days"
                      inputMode="numeric"
                      aria-label={`Prize #${i + 1} days`}
                      className={cn(adminInput, "h-9")}
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
          <button className={cn(adminButton, "bg-brand text-white")}>Save program settings</button>
        </ActionForm>
      </section>

      {cfg.levels.map((t, level) => (
        <section key={level} className="glass rounded-2xl p-5" data-testid={`tier-settings-${level}`}>
          <ActionForm action={saveTier}>
            <div className="flex flex-wrap items-center gap-2">
              <TierBadge level={level} name={t.name} size="md" />
              <span className="text-xs text-muted">Level {level + 1} of 4</span>
            </div>
            <input type="hidden" name="level" value={level} />
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <Input label="Name" name="name" defaultValue={t.name} required maxLength={30} />
              <Input
                label="Approved deposits from (USD)"
                name="minDepositsUsd"
                defaultValue={t.minDepositsUsd}
                inputMode="numeric"
                disabled={level === 0}
                hint={level === 0 ? "Every member starts here" : undefined}
              />
              <Input label="Trading fee discount %" name="feeDiscountPct" defaultValue={t.feeDiscountPct} inputMode="numeric" />
              <Input
                label="Friend's welcome discount %"
                name="referralWelcomePct"
                defaultValue={t.referralWelcomePct}
                inputMode="numeric"
                hint="Given to people who join with this tier's code"
              />
              <Input
                label="Referrer's reward %"
                name="referralRewardPct"
                defaultValue={t.referralRewardPct}
                inputMode="numeric"
                hint="Earned per qualified friend"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Input label="Withdrawal review (text)" name="withdrawalReview" defaultValue={t.withdrawalReview} maxLength={120} />
              <Input label="Support (text)" name="support" defaultValue={t.support} maxLength={120} />
              <Input label="Short description" name="summary" defaultValue={t.summary} maxLength={300} />
            </div>
            <label className="block">
              <span className="mb-1 block text-xs text-muted">
                Extra benefit lines (one per line; the discounts, withdrawal review and support lines are added
                automatically)
              </span>
              <textarea
                name="benefits"
                rows={3}
                defaultValue={t.benefits.join("\n")}
                className="w-full rounded-lg border border-line-strong bg-surface p-3 text-sm outline-none focus:border-accent"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-muted">
                Full terms (shown on the tier&apos;s &ldquo;See full terms &amp; benefits&rdquo; page; blank line = new
                paragraph)
              </span>
              <textarea
                name="terms"
                rows={8}
                defaultValue={t.terms}
                maxLength={10_000}
                className="w-full rounded-lg border border-line-strong bg-surface p-3 text-sm outline-none focus:border-accent"
              />
            </label>
            <button className={cn(adminButton, "bg-brand text-white")}>Save {t.name}</button>
          </ActionForm>
        </section>
      ))}
    </div>
  );
}
