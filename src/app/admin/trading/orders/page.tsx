import Link from "next/link";
import { requirePermission } from "@/server/admin/rbac";
import { db } from "@/server/db";
import { LocalTime } from "@/components/ui/local-time";
import { durationLabel } from "@/lib/sim/calc";
import { cn } from "@/lib/utils";

export const metadata = { title: "Pending orders" };

/** Pending (and recently finished) simulated orders across customers (read-only). */
export default async function AdminPendingOrders({ searchParams }: PageProps<"/admin/trading/orders">) {
  await requirePermission("trading.view");
  const sp = await searchParams;
  const done = sp.view === "done";
  const userId = typeof sp.user === "string" ? sp.user : undefined;
  const orders = await db.simOrder.findMany({
    where: { status: done ? { not: "PENDING" } : "PENDING", ...(userId ? { userId } : {}) },
    include: { instrument: { select: { digits: true } }, user: { select: { id: true, name: true, email: true } } },
    orderBy: done ? { updatedAt: "desc" } : { createdAt: "desc" },
    take: 300,
  });
  return (
    <div className="space-y-4">
      <div className="flex gap-2 text-sm">
        <Link
          href="/admin/trading/orders"
          className={cn(
            "rounded-full border px-3 py-1.5",
            !done ? "border-accent/50 bg-surface-strong" : "border-line text-muted",
          )}
        >
          Pending
        </Link>
        <Link
          href="/admin/trading/orders?view=done"
          className={cn(
            "rounded-full border px-3 py-1.5",
            done ? "border-accent/50 bg-surface-strong" : "border-line text-muted",
          )}
        >
          Filled, cancelled &amp; expired
        </Link>
      </div>
      <div className="glass overflow-x-auto rounded-2xl">
        <table className="w-full min-w-[960px] text-sm" data-testid="admin-orders">
          <thead className="text-left text-xs text-subtle uppercase">
            <tr className="border-b border-line">
              <th className="px-4 py-3 font-medium">Customer</th>
              <th className="px-4 py-3 font-medium">Order</th>
              <th className="px-4 py-3 text-right font-medium">Lots</th>
              <th className="px-4 py-3 text-right font-medium">Price</th>
              <th className="px-4 py-3 font-medium">Duration after fill</th>
              <th className="px-4 py-3 font-medium">Valid until</th>
              <th className="px-4 py-3 font-medium">{done ? "Outcome" : "Placed"}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {orders.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-muted">
                  No orders.
                </td>
              </tr>
            )}
            {orders.map((o) => (
              <tr key={o.id}>
                <td className="px-4 py-3">
                  <Link href={`/admin/users/${o.user.id}#trading`} className="font-medium hover:underline">
                    {o.user.name}
                  </Link>
                  <span className="block text-xs text-muted">{o.user.email}</span>
                </td>
                <td className="px-4 py-3">
                  <span className={cn("mr-2 text-xs font-bold", o.type.startsWith("BUY") ? "text-up" : "text-down")}>
                    {o.type.replace("_", " ")}
                  </span>
                  {o.symbol}
                </td>
                <td className="tabular px-4 py-3 text-right">{Number(o.lots)}</td>
                <td className="tabular px-4 py-3 text-right">{Number(o.price).toFixed(o.instrument.digits)}</td>
                <td className="px-4 py-3 text-xs">{durationLabel(o.durationSec)}</td>
                <td className="px-4 py-3 text-xs">
                  {o.expiresAt ? <LocalTime date={o.expiresAt.toISOString()} /> : "Until cancelled"}
                </td>
                <td className="px-4 py-3 text-xs">
                  {done ? (
                    <>
                      <span className="font-semibold">{o.status.toLowerCase()}</span>
                      {o.fillPrice ? ` at ${Number(o.fillPrice).toFixed(o.instrument.digits)}` : ""}
                      {o.note ? <span className="block text-muted">{o.note}</span> : null}
                    </>
                  ) : (
                    <LocalTime date={o.createdAt.toISOString()} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
