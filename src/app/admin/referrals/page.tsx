import Link from "next/link";
import { requirePermission } from "@/server/admin/rbac";
import { referralReport } from "@/server/referrals";
import { tierLevels, tierSettings } from "@/server/tiers";
import { TierBadge } from "@/components/tiers/tier-badge";
import { LocalTime } from "@/components/ui/local-time";

const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");

/** Referral report: funnel, top referrers (sign-ups per code), blocked referrals. */
export default async function ReferralReportPage() {
  await requirePermission("referrals.manage");
  const [report, cfg] = await Promise.all([referralReport(), tierSettings()]);
  const levels = await tierLevels(report.top.map((t) => t.user_id), cfg);
  const f = report.funnel;

  return (
    <div className="space-y-5">
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-testid="referral-funnel">
        {[
          ["Referred sign-ups", f.total, ""],
          ["Verified (KYC approved)", f.verified, pct(f.verified, f.total)],
          ["Made a first deposit", f.deposited, pct(f.deposited, f.total)],
          ["Qualified (both)", f.qualified, pct(f.qualified, f.total)],
          ["Blocked (duplicate check)", f.blocked, pct(f.blocked, f.total)],
        ].map(([label, value, rate]) => (
          <div key={String(label)} className="glass rounded-2xl p-4">
            <p className="text-xs text-muted">{label}</p>
            <p className="tabular mt-1 text-2xl font-semibold">{value}</p>
            {rate && <p className="text-xs text-subtle">{rate} of sign-ups</p>}
          </div>
        ))}
      </section>

      <section className="glass rounded-2xl p-5">
        <h2 className="font-semibold">Top referrers and sign-ups per code</h2>
        <p className="mt-0.5 text-xs text-muted">All time. Clicks are visits to the customer&apos;s /r/CODE link.</p>
        {report.top.length === 0 ? (
          <p className="mt-4 text-sm text-muted">No referrals yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm" data-testid="top-referrers">
              <thead className="text-left text-xs text-subtle uppercase">
                <tr className="border-b border-line">
                  <th className="py-2 pr-4 font-medium">Customer</th>
                  <th className="py-2 pr-4 font-medium">Code</th>
                  <th className="py-2 pr-4 font-medium">Tier</th>
                  <th className="py-2 pr-4 text-right font-medium">Clicks</th>
                  <th className="py-2 pr-4 text-right font-medium">Sign-ups</th>
                  <th className="py-2 pr-4 text-right font-medium">Verified</th>
                  <th className="py-2 pr-4 text-right font-medium">Deposited</th>
                  <th className="py-2 pr-4 text-right font-medium">Qualified</th>
                  <th className="py-2 pr-4 text-right font-medium">Blocked</th>
                  <th className="py-2 text-right font-medium">Conversion</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {report.top.map((t) => {
                  const level = levels.get(t.user_id) ?? 0;
                  return (
                    <tr key={t.user_id}>
                      <td className="py-2 pr-4">
                        <Link href={`/admin/users/${t.user_id}#referrals`} className="font-medium hover:underline">
                          {t.name}
                        </Link>
                        <span className="block text-xs text-muted">{t.email}</span>
                      </td>
                      <td className="py-2 pr-4 font-mono text-xs">{t.code ?? "—"}</td>
                      <td className="py-2 pr-4">
                        <TierBadge level={level} name={cfg.levels[level].name} />
                      </td>
                      <td className="tabular py-2 pr-4 text-right">{t.clicks}</td>
                      <td className="tabular py-2 pr-4 text-right">{t.total}</td>
                      <td className="tabular py-2 pr-4 text-right">{t.verified}</td>
                      <td className="tabular py-2 pr-4 text-right">{t.deposited}</td>
                      <td className="tabular py-2 pr-4 text-right font-semibold">{t.qualified}</td>
                      <td className="tabular py-2 pr-4 text-right text-down">{t.blocked || ""}</td>
                      <td className="tabular py-2 text-right">{pct(t.qualified, t.total)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="glass rounded-2xl p-5">
        <h2 className="font-semibold">Blocked referrals</h2>
        <p className="mt-0.5 text-xs text-muted">
          Sign-ups that looked like the referrer&apos;s own account. The accounts work normally; the referral earns no
          bonus and doesn&apos;t count on the leaderboard.
        </p>
        {report.blocked.length === 0 ? (
          <p className="mt-4 text-sm text-muted">None.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm" data-testid="blocked-referrals">
              <thead className="text-left text-xs text-subtle uppercase">
                <tr className="border-b border-line">
                  <th className="py-2 pr-4 font-medium">When</th>
                  <th className="py-2 pr-4 font-medium">Referrer</th>
                  <th className="py-2 pr-4 font-medium">New account</th>
                  <th className="py-2 font-medium">Signal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {report.blocked.map((b) => (
                  <tr key={b.id}>
                    <td className="py-2 pr-4 text-xs whitespace-nowrap">
                      <LocalTime date={b.createdAt.toISOString()} />
                    </td>
                    <td className="py-2 pr-4">
                      <Link href={`/admin/users/${b.referrer.id}#referrals`} className="hover:underline">
                        {b.referrer.name}
                      </Link>
                      <span className="block text-xs text-muted">{b.referrer.email}</span>
                    </td>
                    <td className="py-2 pr-4">
                      <Link href={`/admin/users/${b.referee.id}#referrals`} className="hover:underline">
                        {b.referee.name}
                      </Link>
                      <span className="block text-xs text-muted">{b.referee.email}</span>
                    </td>
                    <td className="py-2 text-down">{b.blockedReason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
