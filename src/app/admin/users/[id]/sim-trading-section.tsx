import Link from "next/link";
import { db } from "@/server/db";
import { accountSnapshot } from "@/server/sim/account";
import { simAdjustments } from "@/server/sim/admin";
import { ActionForm } from "@/components/admin/action-form";
import { adminButton, adminInput } from "@/components/admin/styles";
import { LocalTime } from "@/components/ui/local-time";
import { cn } from "@/lib/utils";
import { adjustSim, setSimStatus } from "../../trading/actions";

const usd = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const tone = (n: number) => (n > 0 ? "text-up" : n < 0 ? "text-down" : "");

/**
 * Admin user page: the customer's SIMULATED trading account. Balance
 * adjustments are recorded with previous balance, amount, new balance, reason,
 * administrator and time, and stay separate from trading results.
 */
export async function SimTradingSection({
  userId,
  canAdjust,
  canManage,
}: {
  userId: string;
  canAdjust: boolean;
  canManage: boolean;
}) {
  const ta = await db.tradingAccount.findUnique({ where: { userId } });
  const [snap, adjustments, closed] = await Promise.all([
    ta ? accountSnapshot(ta) : Promise.resolve(null),
    simAdjustments(userId),
    ta
      ? db.simDeal.aggregate({
          where: { tradingAccountId: ta.id },
          _sum: { profitUsd: true, commissionUsd: true },
          _count: { _all: true },
        })
      : Promise.resolve(null),
  ]);
  const m = snap?.metrics;
  const realized = closed ? Number(closed._sum.profitUsd ?? 0) - Number(closed._sum.commissionUsd ?? 0) : 0;

  return (
    <section
      id="trading"
      className="glass min-w-0 scroll-mt-6 space-y-5 rounded-2xl p-5"
      data-testid="admin-sim-trading"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 font-semibold">
            Simulated trading
            <span className="rounded-full bg-warn/15 px-2 py-0.5 text-[11px] font-bold tracking-wider text-warn">
              SIMULATED
            </span>
          </h2>
          <p className="mt-0.5 text-xs text-muted">Separate from real balances. Never withdrawable or transferable.</p>
        </div>
        {ta && (
          <span className="flex gap-3 text-xs">
            <Link href={`/admin/trading/positions?user=${userId}`} className="text-muted hover:text-fg">
              Open positions →
            </Link>
            <Link href={`/admin/trading/trades?user=${userId}`} className="text-muted hover:text-fg">
              Closed trades →
            </Link>
          </span>
        )}
      </div>

      {!ta ? (
        <p className="text-sm text-muted">
          No simulated trading account yet. It is created when the customer opens the terminal or when you credit it
          below.
        </p>
      ) : (
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          {[
            ["Balance", usd(m!.balance), ""],
            ["Equity", usd(m!.equity), ""],
            ["Used / free margin", `${usd(m!.usedMargin)} / ${usd(m!.freeMargin)}`, ""],
            ["Open positions", String(m!.openPositions), ""],
            ["Unrealised P&L", usd(m!.unrealized), tone(m!.unrealized)],
            ["Realised P&L (net)", usd(realized), tone(realized)],
            ["Executions", String(closed?._count._all ?? 0), ""],
            [
              "Permission",
              ta.status.replace("_", " "),
              ta.status === "ENABLED" ? "text-up" : ta.status === "CLOSE_ONLY" ? "text-warn" : "text-down",
            ],
          ].map(([k, v, c]) => (
            <div key={k} className="rounded-xl border border-line bg-surface p-3">
              <dt className="text-xs text-muted">{k}</dt>
              <dd className={cn("tabular mt-0.5 font-semibold", c)}>{v}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        {canAdjust && (
          <ActionForm action={adjustSim} className="rounded-xl border border-line p-4">
            <h3 className="text-sm font-semibold">Credit or debit simulated balance</h3>
            <input type="hidden" name="userId" value={userId} />
            <label className="block">
              <span className="mb-1 block text-xs text-muted">Amount (simulated USD, signed)</span>
              <input name="amount" placeholder="+10000 or -250" className={adminInput} required inputMode="decimal" />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-muted">Reason (internal, required)</span>
              <input
                name="reason"
                placeholder="e.g. Starting balance for practice account"
                className={adminInput}
                required
                minLength={5}
                maxLength={500}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-muted">Note shown to the customer (optional)</span>
              <input
                name="note"
                placeholder="Simulated funds added by Trade In Orbit"
                className={adminInput}
                maxLength={160}
              />
            </label>
            <button className={cn(adminButton, "bg-brand text-white")}>Apply adjustment</button>
            <p className="text-xs text-subtle">
              Recorded as a manual adjustment, not as trading profit or loss. A debit can&apos;t take margin in use.
            </p>
          </ActionForm>
        )}
        {canManage && (
          <ActionForm action={setSimStatus} className="rounded-xl border border-line p-4">
            <h3 className="text-sm font-semibold">Trading permission</h3>
            <input type="hidden" name="userId" value={userId} />
            <select name="status" defaultValue={ta?.status ?? "ENABLED"} className={adminInput}>
              <option value="ENABLED">Enabled: can open and close</option>
              <option value="CLOSE_ONLY">Close only: can close, can&apos;t open</option>
              <option value="DISABLED">Disabled: no trading (engine still settles)</option>
            </select>
            <input
              name="reason"
              placeholder="Reason (internal)"
              className={adminInput}
              required
              minLength={5}
              maxLength={500}
            />
            <button className={cn(adminButton, "bg-surface-strong")}>Save permission</button>
          </ActionForm>
        )}
      </div>

      <div>
        <h3 className="text-sm font-semibold">Manual adjustments</h3>
        {adjustments.length === 0 ? (
          <p className="mt-2 text-sm text-muted">None.</p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm" data-testid="admin-sim-adjustments">
              <thead className="text-left text-xs text-subtle uppercase">
                <tr className="border-b border-line">
                  <th className="py-2 pr-4 font-medium">Date</th>
                  <th className="py-2 pr-4 font-medium">Administrator</th>
                  <th className="py-2 pr-4 text-right font-medium">Previous</th>
                  <th className="py-2 pr-4 text-right font-medium">Amount</th>
                  <th className="py-2 pr-4 text-right font-medium">New balance</th>
                  <th className="py-2 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {adjustments.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2 pr-4 text-xs">
                      <LocalTime date={a.at.toISOString()} />
                    </td>
                    <td className="py-2 pr-4">{a.admin}</td>
                    <td className="tabular py-2 pr-4 text-right">{usd(a.previous)}</td>
                    <td className={cn("tabular py-2 pr-4 text-right font-medium", tone(a.amount))}>
                      {a.amount > 0 ? "+" : ""}
                      {usd(a.amount)}
                    </td>
                    <td className="tabular py-2 pr-4 text-right">{usd(a.next)}</td>
                    <td className="py-2 text-xs break-words text-muted">
                      {a.reason}
                      {a.note && a.note !== a.reason ? (
                        <span className="block text-subtle">Customer note: {a.note}</span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
