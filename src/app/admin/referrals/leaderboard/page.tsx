import Link from "next/link";
import { requirePermission } from "@/server/admin/rbac";
import { disqualifications, finalizeDueMonth, leadersFor, pastWinners, prizeText } from "@/server/leaderboard";
import { tierSettings } from "@/server/tiers";
import { db } from "@/server/db";
import { ActionForm } from "@/components/admin/action-form";
import { adminButton, adminInput } from "@/components/admin/styles";
import { TierBadge } from "@/components/tiers/tier-badge";
import { LocalTime } from "@/components/ui/local-time";
import { monthKey, monthLabel } from "@/lib/tiers";
import { cn } from "@/lib/utils";
import { disqualifyLeader } from "../actions";

export const metadata = { title: "Referral leaderboard" };

/**
 * Live standings for this month (computed from qualified referrals only; no
 * manual ranking), disqualifications with reasons, and past winners.
 */
export default async function AdminLeaderboardPage() {
  await requirePermission("referrals.manage");
  await finalizeDueMonth().catch(() => {});
  const month = monthKey(new Date());
  const [leaders, cfg, dqs, past] = await Promise.all([
    leadersFor(month),
    tierSettings(),
    disqualifications(month),
    pastWinners(),
  ]);
  const emails = new Map(
    (
      await db.user.findMany({ where: { id: { in: leaders.map((l) => l.userId) } }, select: { id: true, email: true } })
    ).map((u) => [u.id, u.email]),
  );

  return (
    <div className="space-y-5">
      <section className="glass rounded-2xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-semibold">{monthLabel(month)}: live standings</h2>
            <p className="mt-0.5 text-xs text-muted">
              Qualified referrals this month (verified + first deposit approved). Rankings can&apos;t be edited; you can
              only disqualify a member, with a reason. The month closes automatically on the 1st and prizes are granted
              then.
            </p>
          </div>
          <Link href="/admin/referrals/settings" className="text-sm font-semibold text-accent hover:underline">
            Prizes &amp; switches
          </Link>
        </div>
        {!cfg.leaderboard.enabled && (
          <p className="mt-3 rounded-lg bg-warn/10 px-3 py-2 text-sm text-warn">
            The leaderboard is switched off: customers don&apos;t see it and no prizes are granted.
          </p>
        )}
        {leaders.length === 0 ? (
          <p className="mt-4 text-sm text-muted">No qualified referrals yet this month.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm" data-testid="admin-leaders">
              <thead className="text-left text-xs text-subtle uppercase">
                <tr className="border-b border-line">
                  <th className="py-2 pr-4 font-medium">Rank</th>
                  <th className="py-2 pr-4 font-medium">Member</th>
                  <th className="py-2 pr-4 font-medium">Tier</th>
                  <th className="py-2 pr-4 text-right font-medium">Qualified</th>
                  <th className="py-2 pr-4 font-medium">Prize</th>
                  <th className="py-2 font-medium">Disqualify (reason required)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {leaders.map((l) => (
                  <tr key={l.userId} className="align-top">
                    <td className="tabular py-2 pr-4 font-bold">#{l.rank}</td>
                    <td className="py-2 pr-4">
                      <Link href={`/admin/users/${l.userId}#referrals`} className="font-medium hover:underline">
                        {l.name}
                      </Link>
                      <span className="block text-xs text-muted">{emails.get(l.userId)}</span>
                    </td>
                    <td className="py-2 pr-4">
                      <TierBadge level={l.level} name={cfg.levels[l.level].name} />
                    </td>
                    <td className="tabular py-2 pr-4 text-right font-semibold">{l.count}</td>
                    <td className="py-2 pr-4 text-xs">{prizeText(cfg.leaderboard.prizes[l.rank - 1]) ?? "—"}</td>
                    <td className="py-2">
                      <ActionForm action={disqualifyLeader} className="flex flex-wrap gap-2 space-y-0">
                        <input type="hidden" name="userId" value={l.userId} />
                        <input type="hidden" name="month" value={month} />
                        <input
                          name="reason"
                          required
                          minLength={5}
                          placeholder="Reason"
                          aria-label={`Reason to disqualify ${l.name}`}
                          className={cn(adminInput, "h-9 w-56")}
                        />
                        <button className={cn(adminButton, "bg-down/15 text-down")}>Disqualify</button>
                      </ActionForm>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="glass rounded-2xl p-5">
        <h2 className="font-semibold">Disqualified this month</h2>
        {dqs.length === 0 ? (
          <p className="mt-3 text-sm text-muted">None.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line text-sm" data-testid="disqualified">
            {dqs.map((d) => (
              <li key={d.id} className="py-2">
                <span className="font-medium">{d.user.name}</span> <span className="text-muted">({d.user.email})</span>
                <span className="block text-xs text-muted">
                  <LocalTime date={d.createdAt.toISOString()} /> · {d.reason}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="glass rounded-2xl p-5">
        <h2 className="font-semibold">Past winners</h2>
        {past.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No month has closed yet.</p>
        ) : (
          <div className="mt-3 space-y-4" data-testid="past-winners">
            {past.map((m) => (
              <div key={m.month}>
                <p className="text-sm font-semibold">
                  {m.label}{" "}
                  <span className="text-xs font-normal text-muted">
                    closed <LocalTime date={m.finalizedAt.toISOString()} />
                  </span>
                </p>
                {m.winners.length === 0 ? (
                  <p className="text-sm text-muted">No qualified referrals that month.</p>
                ) : (
                  <ol className="mt-1 space-y-1 text-sm">
                    {m.winners.map((w) => (
                      <li key={w.id} className="flex flex-wrap gap-x-3">
                        <span className="tabular w-8 font-bold">#{w.rank}</span>
                        <Link href={`/admin/users/${w.user.id}`} className="hover:underline">
                          {w.user.name}
                        </Link>
                        <span className="text-muted">{w.referrals} referrals</span>
                        <span className="text-xs text-muted">
                          {w.prizePct ? `Prize: ${w.prizePct}% off fees for ${w.prizeDays} days` : "No prize"}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
