import { requirePermission } from "@/server/admin/rbac";
import { db } from "@/server/db";
import { ReferralsSubnav } from "@/components/admin/referrals-subnav";

export const metadata = { title: "Referrals & tiers" };

/** Admin -> Referrals & tiers (Admin and Super admin). */
export default async function ReferralsLayout({ children }: LayoutProps<"/admin/referrals">) {
  await requirePermission("referrals.manage");
  const pending = await db.tierRequest.count({ where: { status: "PENDING" } });
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Referrals &amp; tiers</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Referral codes, account tiers and the monthly referral leaderboard. Every bonus is a trading-fee discount,
          never cash. Tiers come from approved real deposits; changing a tier never touches any deposit, balance or
          transaction. All changes are in the audit log.
        </p>
      </div>
      <ReferralsSubnav pendingRequests={pending} />
      {children}
    </div>
  );
}
