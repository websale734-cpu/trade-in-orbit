import { can, requirePermission } from "@/server/admin/rbac";
import { TradingSubnav } from "@/components/admin/trading-subnav";

export const metadata = { title: { default: "Trading", template: "%s · Trading · Trade In Orbit Admin" } };

/** Trading Management: simulated trading terminal administration. */
export default async function AdminTradingLayout({ children }: LayoutProps<"/admin/trading">) {
  const { user } = await requirePermission("trading.view");
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold tracking-tight">
          Trading management
          <span className="rounded-full bg-warn/15 px-2.5 py-0.5 text-xs font-bold tracking-wider text-warn">
            SIMULATED
          </span>
        </h1>
        <p className="max-w-3xl text-sm text-muted">
          Customers trade simulated money at real market prices. Positions settle only through the engine at market
          prices; staff can configure the platform and adjust simulated balances (kept separate from trading results),
          but can&apos;t change trade prices or outcomes.
        </p>
        <TradingSubnav canManage={can(user, "trading.manage")} />
      </div>
      {children}
    </div>
  );
}
