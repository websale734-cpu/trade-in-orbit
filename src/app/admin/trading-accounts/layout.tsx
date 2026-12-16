import { requirePermission } from "@/server/admin/rbac";

export const metadata = {
  title: { default: "Account management", template: "%s · Account management · Trade In Orbit Admin" },
};

/**
 * Admin -> Account management: every customer's demo and live accounts in one
 * place, and everything on the customer's Account & Statements page (admins only).
 */
export default async function AccountManagementLayout({ children }: LayoutProps<"/admin/trading-accounts">) {
  await requirePermission("trading.manage");
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Account management</h1>
        <p className="max-w-3xl text-sm text-muted">
          Every customer&apos;s demo and live accounts in one place. Open a customer to manage everything on their
          Account &amp; Statements page: account figures, positions, trading performance, account activity, statements
          and the audit log. Demo accounts use simulated money and every change is a recorded, labelled entry that the
          customer sees within seconds. Live accounts show real money and are read-only here.
        </p>
      </div>
      {children}
    </div>
  );
}
