import { requirePermission } from "@/server/admin/rbac";
import { tradingSettings } from "@/server/sim/core";
import { CANDLE_TIMEFRAMES } from "@/server/market-data/types";
import { ActionForm } from "@/components/admin/action-form";
import { adminButton, adminInput } from "@/components/admin/styles";
import { cn } from "@/lib/utils";
import { saveTradingSettings } from "../actions";

export const metadata = { title: "Settings" };

const fmtDuration = (s: number) =>
  s % 86_400 === 0 ? `${s / 86_400}d` : s % 3_600 === 0 ? `${s / 3_600}h` : `${s / 60}m`;

function Check({ name, label, on, hint }: { name: string; label: string; on: boolean; hint?: string }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" name={name} defaultChecked={on} className="mt-0.5 h-4 w-4 accent-[var(--accent-violet)]" />
      <span>
        {label}
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
    </label>
  );
}

function Field({ name, label, value, hint }: { name: string; label: string; value: string | number; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-muted">{label}</span>
      <input name={name} defaultValue={String(value)} className={adminInput} required />
      {hint && <span className="mt-1 block text-xs text-subtle">{hint}</span>}
    </label>
  );
}

/** Platform-wide simulated trading settings (per-instrument specs live under Instruments). */
export default async function AdminTradingSettings() {
  await requirePermission("trading.manage");
  const s = await tradingSettings();
  return (
    <ActionForm action={saveTradingSettings} className="max-w-3xl space-y-6">
      <section className="glass space-y-3 rounded-2xl p-5">
        <h2 className="font-semibold">Trading</h2>
        <Check
          name="enabled"
          label="Allow new positions and orders"
          on={s.enabled}
          hint="Off = customers can only close positions and cancel orders; the engine keeps settling."
        />
        <Check name="pendingOrders" label="Pending orders (limit / stop)" on={s.pendingOrders} />
        <Check name="trailingStops" label="Trailing stops" on={s.trailingStops} />
        <Check name="partialClose" label="Partial position closing" on={s.partialClose} />
      </section>

      <section className="glass space-y-4 rounded-2xl p-5">
        <h2 className="font-semibold">Chart timeframes</h2>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {CANDLE_TIMEFRAMES.map((t) => (
            <Check key={t} name={`tf_${t}`} label={t.toUpperCase()} on={s.timeframes.includes(t)} />
          ))}
        </div>
      </section>

      <section className="glass space-y-4 rounded-2xl p-5">
        <h2 className="font-semibold">Trade durations</h2>
        <Field
          name="durations"
          label="Durations offered"
          value={s.durations.map(fmtDuration).join(", ")}
          hint="Comma-separated, e.g. 1m, 5m, 15m, 1h, 4h, 1d (minimum 1m). The position closes automatically when its duration ends."
        />
        <Check name="allowNoExpiry" label='Also allow "Until closed" (no expiry)' on={s.allowNoExpiry} />
      </section>

      <section className="glass rounded-2xl p-5">
        <h2 className="font-semibold">Limits and margin</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field name="minTradeUsd" label="Minimum trade amount (notional, simulated USD)" value={s.minTradeUsd} />
          <Field name="maxTradeUsd" label="Maximum trade amount (notional, simulated USD)" value={s.maxTradeUsd} />
          <Field name="maxOpenPositions" label="Max open positions per customer" value={s.maxOpenPositions} />
          <Field name="maxPendingOrders" label="Max pending orders per customer" value={s.maxPendingOrders} />
          <Field
            name="marginCallPct"
            label="Margin call level (%)"
            value={s.marginCallPct}
            hint="Customer is notified (at most hourly)."
          />
          <Field
            name="stopOutPct"
            label="Stop-out level (%)"
            value={s.stopOutPct}
            hint="Positions close, biggest loss first."
          />
        </div>
        <p className="mt-4 text-xs text-subtle">
          Leverage, spreads, commissions and lot limits are set per instrument.
        </p>
      </section>

      <button className={cn(adminButton, "bg-brand h-11 px-6 text-white")}>Save settings</button>
    </ActionForm>
  );
}
