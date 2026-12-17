import Link from "next/link";
import { requirePermission } from "@/server/admin/rbac";
import { db } from "@/server/db";
import { tierLevels, tierSettings } from "@/server/tiers";
import { ActionForm } from "@/components/admin/action-form";
import { adminButton, adminInput } from "@/components/admin/styles";
import { TierBadge } from "@/components/tiers/tier-badge";
import { LocalTime } from "@/components/ui/local-time";
import { formatUsd0 } from "@/lib/tiers";
import { cn } from "@/lib/utils";
import { decideTierRequest } from "../actions";

export const metadata = { title: "Tier requests" };

/**
 * "Request Platinum membership" submissions: the customer's details and their
 * REAL deposit history (approved, rejected and pending), with Approve / Decline.
 */
export default async function TierRequestsPage() {
  await requirePermission("referrals.manage");
  const [requests, cfg] = await Promise.all([
    db.tierRequest.findMany({
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: 50,
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            kycStatus: true,
            createdAt: true,
            deposits: {
              where: { sandbox: false },
              orderBy: { createdAt: "desc" },
              take: 20,
              select: { id: true, assetCode: true, amount: true, usdValue: true, status: true, createdAt: true, completedAt: true },
            },
          },
        },
      },
    }),
    tierSettings(),
  ]);
  const levels = await tierLevels(requests.map((r) => r.userId), cfg);
  const deciders = new Map(
    (
      await db.user.findMany({
        where: { id: { in: requests.map((r) => r.decidedById).filter((x): x is string => !!x) } },
        select: { id: true, name: true },
      })
    ).map((u) => [u.id, u.name]),
  );

  if (requests.length === 0) return <p className="glass rounded-2xl p-5 text-sm text-muted">No requests yet.</p>;

  return (
    <div className="space-y-4" data-testid="tier-requests">
      {requests.map((r) => {
        const level = levels.get(r.userId) ?? 0;
        const approvedTotal = r.user.deposits
          .filter((d) => d.status === "COMPLETED")
          .reduce((s, d) => s + Number(d.usdValue ?? 0), 0);
        return (
          <section key={r.id} id={r.id} className="glass scroll-mt-6 rounded-2xl p-5" data-testid="tier-request">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-semibold">
                  {cfg.levels[r.requestedLevel]?.name} membership request ·{" "}
                  <Link href={`/admin/users/${r.userId}#referrals`} className="hover:underline">
                    {r.name}
                  </Link>
                </h2>
                <p className="text-xs text-muted">
                  {r.email} · account ID <span className="font-mono">{r.userId}</span> · sent{" "}
                  <LocalTime date={r.createdAt.toISOString()} />
                </p>
              </div>
              <span
                className={cn(
                  "rounded-full px-2.5 py-1 text-xs font-semibold",
                  r.status === "PENDING" ? "bg-warn/15 text-warn" : r.status === "APPROVED" ? "bg-up/10 text-up" : "bg-down/10 text-down",
                )}
                data-testid="request-status"
              >
                {r.status === "PENDING" ? "Waiting for review" : r.status === "APPROVED" ? "Approved" : "Declined"}
              </span>
            </div>

            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <div className="space-y-3 text-sm">
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
                  <dt className="text-muted">Current tier</dt>
                  <dd>
                    <TierBadge level={level} name={cfg.levels[level].name} />
                  </dd>
                  <dt className="text-muted">Approved deposits</dt>
                  <dd className="tabular">{formatUsd0(approvedTotal)}</dd>
                  <dt className="text-muted">KYC</dt>
                  <dd>{r.user.kycStatus}</dd>
                  <dt className="text-muted">Joined</dt>
                  <dd>
                    <LocalTime date={r.user.createdAt.toISOString()} />
                  </dd>
                </dl>
                <p className="rounded-xl bg-surface-strong p-3 whitespace-pre-line">{r.message}</p>
                {r.status !== "PENDING" && (
                  <p className="text-xs text-muted">
                    {r.status === "APPROVED" ? "Approved" : "Declined"} by {deciders.get(r.decidedById ?? "") ?? "staff"}
                    {r.decidedAt && (
                      <>
                        {" "}
                        on <LocalTime date={r.decidedAt.toISOString()} />
                      </>
                    )}
                    {r.decisionNote && <> · {r.decisionNote}</>}
                  </p>
                )}
              </div>
              <div>
                <p className="mb-2 text-xs font-semibold text-muted uppercase">Real deposit history</p>
                {r.user.deposits.length === 0 ? (
                  <p className="text-sm text-muted">No deposits.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[420px] text-xs" data-testid="request-deposits">
                      <thead className="text-left text-subtle">
                        <tr className="border-b border-line">
                          <th className="py-1.5 pr-3 font-medium">Date</th>
                          <th className="py-1.5 pr-3 font-medium">Amount</th>
                          <th className="py-1.5 pr-3 text-right font-medium">USD at approval</th>
                          <th className="py-1.5 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {r.user.deposits.map((d) => (
                          <tr key={d.id}>
                            <td className="py-1.5 pr-3 whitespace-nowrap">
                              <LocalTime date={(d.completedAt ?? d.createdAt).toISOString()} />
                            </td>
                            <td className="tabular py-1.5 pr-3">
                              {Number(d.amount).toLocaleString("en-US", { maximumFractionDigits: 8 })} {d.assetCode}
                            </td>
                            <td className="tabular py-1.5 pr-3 text-right">
                              {d.usdValue !== null ? formatUsd0(Number(d.usdValue)) : "—"}
                            </td>
                            <td className="py-1.5">{d.status === "COMPLETED" ? "Approved" : d.status.toLowerCase()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {r.status === "PENDING" && (
              <ActionForm action={decideTierRequest} className="mt-4 border-t border-line pt-4">
                <input type="hidden" name="requestId" value={r.id} />
                <label className="block">
                  <span className="mb-1 block text-xs text-muted">
                    Note (sent to the customer; required to approve). Approving sets the tier with a logged override.
                  </span>
                  <input name="note" maxLength={1000} className={adminInput} />
                </label>
                <div className="flex flex-wrap gap-2">
                  <button name="decision" value="approve" className={cn(adminButton, "bg-up/15 text-up")}>
                    Approve
                  </button>
                  <button name="decision" value="decline" className={cn(adminButton, "bg-down/15 text-down")}>
                    Decline
                  </button>
                </div>
              </ActionForm>
            )}
          </section>
        );
      })}
    </div>
  );
}
