import { requirePermission } from "@/server/admin/rbac";

export const metadata = {
  title: { default: "Trading accounts", template: "%s · Trading accounts · Trade In Orbit Admin" },
};

/** Admin -> Trading accounts: every customer's demo and live accounts in one place (admins only). */
export default async function TradingAccountsLayout({ children }: LayoutProps<"/admin/trading-accounts">) {
  await requirePermission("trading.manage");
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Trading accounts</h1>
        <p className="max-w-3xl text-sm text-muted">
          Every customer&apos;s demo and live accounts in one place. Demo accounts use simulated money: set the balance
          here and the customer&apos;s terminal updates within seconds. Live accounts show real money and are read-only
          here; real balances only change through recorded transactions.
        </p>
      </div>
      {children}
    </div>
  );
}
