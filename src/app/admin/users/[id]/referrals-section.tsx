import Link from "next/link";
import { db } from "@/server/db";
import { tierStatus } from "@/server/tiers";
import { ActionForm } from "@/components/admin/action-form";
import { adminButton, adminInput } from "@/components/admin/styles";
import { TierBadge } from "@/components/tiers/tier-badge";
import { LocalTime } from "@/components/ui/local-time";
import { formatUsd0 } from "@/lib/tiers";
import { cn } from "@/lib/utils";
import { overrideTier, setProfileVisibility } from "../../referrals/actions";

const STATUS = {
  PENDING: ["Pending", "bg-warn/15 text-warn"],
  QUALIFIED: ["Qualified", "bg-up/10 text-up"],
  BLOCKED: ["Blocked", "bg-down/10 text-down"],
} as const;
const SOURCE = {
  AUTO: "Automatic (deposits)",
  OVERRIDE: "Manual override",
  OVERRIDE_CLEARED: "Override removed",
  REQUEST_APPROVED: "Request approved",
} as const;

/**
 * Customer admin page: tier (with manual override), who referred them, who
 * they referred, fee-discount bonuses, tier history and profile visibility.
 */
export async function ReferralsSection({ userId, canManage }: { userId: string; canManage: boolean }) {
  const [user, status, referral, referred, grants, changes] = await Promise.all([
    db.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        role: true,
        referralCode: true,
        leaderboardOptOut: true,
        profileShowJoinDate: true,
        profileShowReferralCount: true,
      },
    }),
    tierStatus(userId),
    db.referral.findUnique({
      where: { refereeId: userId },
      include: { referrer: { select: { id: true, name: true, email: true } } },
    }),
    db.referral.findMany({
      where: { referrerId: userId },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { referee: { select: { id: true, name: true, email: true } } },
    }),
    db.feeDiscountGrant.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 20 }),
    db.tierChange.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 20 }),
  ]);
  if (user.role !== "USER") return null;
  const actors = new Map(
    (
      await db.user.findMany({
        where: { id: { in: changes.map((c) => c.actorId).filter((x): x is string => !!x) } },
        select: { id: true, name: true },
      })
    ).map((a) => [a.id, a.name]),
  );
  const names = status.levels.map((l) => l.name);
  const now = new Date();

  return (
    <section id="referrals" className="glass min-w-0 scroll-mt-6 rounded-2xl p-5" data-testid="admin-referrals">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">Referrals &amp; tier</h2>
          <p className="mt-0.5 text-xs text-muted">
            Tier from approved real deposits (simulated money and admin credits never count). Changing the tier never
            changes any deposit, balance or transaction.
          </p>
        </div>
        <Link href="/admin/referrals" className="text-xs font-semibold text-accent hover:underline">
          Referrals &amp; tiers →
        </Link>
      </div>

      <div className="mt-4 grid gap-5 lg:grid-cols-2">
        <div className="space-y-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 text-sm">
            <dt className="text-muted">Tier</dt>
            <dd className="flex flex-wrap items-center gap-2" data-testid="admin-tier">
              <TierBadge level={status.level} name={status.tier.name} />
              {status.override !== null && (
                <span className="text-xs text-warn">
                  Manual override (deposits alone give {names[status.computedLevel]})
                </span>
              )}
            </dd>
            {status.overrideReason && (
              <>
                <dt className="text-muted">Override reason</dt>
                <dd>{status.overrideReason}</dd>
              </>
            )}
            <dt className="text-muted">Approved deposits</dt>
            <dd className="tabular">{formatUsd0(status.depositsUsd)}</dd>
            <dt className="text-muted">Next tier</dt>
            <dd>{status.next ? `${status.next.name}: ${formatUsd0(status.remainingUsd)} more` : "Top tier"}</dd>
            <dt className="text-muted">Referral code</dt>
            <dd className="font-mono">{user.referralCode ?? "—"}</dd>
            <dt className="text-muted">Referred by</dt>
            <dd data-testid="admin-referred-by">
              {referral ? (
                <>
                  <Link href={`/admin/users/${referral.referrer.id}#referrals`} className="font-medium hover:underline">
                    {referral.referrer.name}
                  </Link>{" "}
                  <span className="text-xs text-muted">
                    ({referral.referrer.email}, code {referral.code}) ·{" "}
                  </span>
                  <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", STATUS[referral.status][1])}>
                    {STATUS[referral.status][0]}
                  </span>
                  {referral.blockedReason && <span className="block text-xs text-down">{referral.blockedReason}</span>}
                </>
              ) : (
                <span className="text-muted">Nobody (no code at sign-up)</span>
              )}
            </dd>
            <dt className="text-muted">Leaderboard</dt>
            <dd>{user.leaderboardOptOut ? "Opted out" : "Shown"}</dd>
          </dl>

          {canManage && (
            <ActionForm action={overrideTier} className="rounded-xl border border-line p-4">
              <p className="text-sm font-semibold">Manual tier override</p>
              <input type="hidden" name="userId" value={userId} />
              <div className="grid gap-3 sm:grid-cols-[13rem_1fr]">
                <select
                  // Re-mount after a save so it shows the tier now in force.
                  key={`${status.override}-${status.computedLevel}`}
                  name="level"
                  defaultValue={status.override === null ? "auto" : String(status.override)}
                  className={adminInput}
                  aria-label="Tier"
                >
                  <option value="auto">Automatic ({names[status.computedLevel]})</option>
                  {names.map((n, i) => (
                    <option key={i} value={i}>
                      {n}
                    </option>
                  ))}
                </select>
                <input
                  name="reason"
                  required
                  minLength={5}
                  maxLength={500}
                  placeholder="Reason (required, logged)"
                  aria-label="Reason"
                  className={adminInput}
                />
              </div>
              <button className={cn(adminButton, "bg-brand text-white")}>Save tier</button>
            </ActionForm>
          )}

          {canManage && (
            <ActionForm action={setProfileVisibility} className="rounded-xl border border-line p-4">
              <p className="text-sm font-semibold">Public profile (seen by people this customer referred)</p>
              <p className="text-xs text-muted">
                Shows the display name and tier. These switches only show or hide the REAL values; they can&apos;t be
                edited.
              </p>
              <input type="hidden" name="userId" value={userId} />
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="showJoinDate" defaultChecked={user.profileShowJoinDate} className="h-4 w-4" />
                Show real join date
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="showReferralCount"
                  defaultChecked={user.profileShowReferralCount}
                  className="h-4 w-4"
                />
                Show real verified referral count
              </label>
              <button className={cn(adminButton, "bg-surface-strong")}>Save visibility</button>
            </ActionForm>
          )}
        </div>

        <div className="min-w-0 space-y-4">
          <div>
            <p className="text-sm font-semibold">Referred by this customer ({referred.length})</p>
            {referred.length === 0 ? (
              <p className="mt-1 text-sm text-muted">Nobody yet.</p>
            ) : (
              <ul className="mt-1 max-h-72 divide-y divide-line overflow-y-auto text-sm" data-testid="admin-referred">
                {referred.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="min-w-0">
                      <Link href={`/admin/users/${r.referee.id}#referrals`} className="font-medium hover:underline">
                        {r.referee.name}
                      </Link>
                      <span className="block text-xs text-muted">
                        {r.referee.email} · joined <LocalTime date={r.createdAt.toISOString()} />
                        {r.blockedReason && <> · {r.blockedReason}</>}
                      </span>
                    </span>
                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", STATUS[r.status][1])}>
                      {STATUS[r.status][0]}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <p className="text-sm font-semibold">Fee-discount bonuses</p>
            {grants.length === 0 ? (
              <p className="mt-1 text-sm text-muted">None.</p>
            ) : (
              <ul className="mt-1 divide-y divide-line text-sm" data-testid="admin-grants">
                {grants.map((g) => (
                  <li key={g.id} className="py-2">
                    <span className="font-medium">{g.description}</span>
                    <span className="block text-xs text-muted">
                      <LocalTime date={g.startsAt.toISOString()} /> → <LocalTime date={g.endsAt.toISOString()} />
                      {g.endsAt <= now ? " · ended" : g.startsAt > now ? " · upcoming" : " · active"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <p className="text-sm font-semibold">Tier history</p>
            {changes.length === 0 ? (
              <p className="mt-1 text-sm text-muted">No changes recorded.</p>
            ) : (
              <ul className="mt-1 divide-y divide-line text-sm" data-testid="admin-tier-history">
                {changes.map((c) => (
                  <li key={c.id} className="py-2">
                    <span className="font-medium">
                      {names[c.fromLevel]} → {names[c.toLevel]}
                    </span>{" "}
                    <span className="text-xs text-muted">{SOURCE[c.source]}</span>
                    <span className="block text-xs text-muted">
                      <LocalTime date={c.createdAt.toISOString()} /> · {c.actorId ? (actors.get(c.actorId) ?? "staff") : "System"}
                      {c.reason && <> · {c.reason}</>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
