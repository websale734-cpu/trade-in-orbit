import { requirePermission } from "@/server/admin/rbac";
import { db } from "@/server/db";
import { ActionForm } from "@/components/admin/action-form";
import { adminButton, adminInput } from "@/components/admin/styles";
import { CATEGORY_LABELS } from "@/lib/sim/calc";
import { cn } from "@/lib/utils";
import { saveInstrument } from "../actions";

export const metadata = { title: "Instruments" };

function Num({ name, label, value, hint }: { name: string; label: string; value: string | number; hint?: string }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs text-muted">{label}</span>
      <input name={name} defaultValue={String(value)} className={adminInput} inputMode="decimal" required />
      {hint && <span className="mt-1 block text-xs text-subtle">{hint}</span>}
    </label>
  );
}

function Check({ name, label, on }: { name: string; label: string; on: boolean }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" name={name} defaultChecked={on} className="h-4 w-4 accent-[var(--accent-violet)]" />
      {label}
    </label>
  );
}

/** Instrument list and contract specifications. Changes apply to new trades; open positions keep their margin and contract size. */
export default async function AdminInstruments() {
  await requirePermission("trading.manage");
  const instruments = await db.instrument.findMany({ orderBy: [{ sortOrder: "asc" }, { symbol: "asc" }] });
  const groups = [...new Set(instruments.map((i) => i.category))];
  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-sm text-muted">
        <strong className="text-fg">Shown</strong> lists the instrument for customers.{" "}
        <strong className="text-fg">Trading</strong> allows new positions and orders (closing is always allowed).{" "}
        <strong className="text-fg">Delayed feed</strong> marks a provider feed that your data plan only delivers
        delayed: it is labelled Delayed and can&apos;t be traded. Spread is in points (1 point = 10<sup>-digits</sup>),
        split evenly around the provider price. Commission is per lot, charged at opening.
      </p>
      {groups.map((g) => (
        <section key={g} className="space-y-3">
          <h2 className="font-semibold">{CATEGORY_LABELS[g]}</h2>
          <div className="space-y-3">
            {instruments
              .filter((i) => i.category === g)
              .map((i) => (
                <details key={i.symbol} className="glass group rounded-2xl" data-testid={`instrument-${i.symbol}`}>
                  <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 p-4">
                    <span className="min-w-0">
                      <span className="font-semibold">{i.symbol}</span>{" "}
                      <span className="text-sm text-muted">{i.name}</span>
                    </span>
                    <span className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5",
                          i.enabled ? "bg-up/15 text-up" : "bg-surface-strong text-muted",
                        )}
                      >
                        {i.enabled ? "Shown" : "Hidden"}
                      </span>
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5",
                          i.tradingEnabled ? "bg-up/15 text-up" : "bg-down/15 text-down",
                        )}
                      >
                        {i.tradingEnabled ? "Trading on" : "Trading off"}
                      </span>
                      {i.delayedFeed && (
                        <span className="rounded-full bg-warn/15 px-2 py-0.5 text-warn">Delayed feed</span>
                      )}
                      <span className="text-muted">
                        1:{i.leverage} · {i.spreadPoints} pts · {i.provider === "BINANCE" ? "Binance" : "Twelve Data"}{" "}
                        {i.providerSymbol}
                      </span>
                    </span>
                  </summary>
                  <ActionForm action={saveInstrument} className="border-t border-line p-4">
                    <input type="hidden" name="symbol" value={i.symbol} />
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <label className="block min-w-0 sm:col-span-2">
                        <span className="mb-1 block text-xs text-muted">Name</span>
                        <input name="name" defaultValue={i.name} className={adminInput} required />
                      </label>
                      <label className="block min-w-0">
                        <span className="mb-1 block text-xs text-muted">
                          Provider symbol ({i.provider === "BINANCE" ? "Binance" : "Twelve Data"})
                        </span>
                        <input name="providerSymbol" defaultValue={i.providerSymbol} className={adminInput} required />
                      </label>
                      <Num name="digits" label="Price digits" value={i.digits} />
                      <Num name="contractSize" label="Contract size (units per lot)" value={Number(i.contractSize)} />
                      <Num name="minLots" label="Minimum lots" value={Number(i.minLots)} />
                      <Num name="maxLots" label="Maximum lots" value={Number(i.maxLots)} />
                      <Num name="lotStep" label="Lot step" value={Number(i.lotStep)} />
                      <Num name="spreadPoints" label="Spread (points)" value={i.spreadPoints} />
                      <Num name="commissionPerLot" label="Commission per lot ($)" value={Number(i.commissionPerLot)} />
                      <Num
                        name="leverage"
                        label="Leverage (1:N)"
                        value={i.leverage}
                        hint={`Margin = ${(100 / i.leverage).toFixed(2)}% of notional`}
                      />
                      <Num
                        name="maxQuoteAgeSec"
                        label="Max price age (seconds)"
                        value={i.maxQuoteAgeSec}
                        hint="Older prices can't be traded"
                      />
                      <Num name="sortOrder" label="Sort order" value={i.sortOrder} />
                    </div>
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-1">
                      <Check name="enabled" label="Shown to customers" on={i.enabled} />
                      <Check name="tradingEnabled" label="Trading enabled" on={i.tradingEnabled} />
                      <Check name="delayedFeed" label="Delayed feed (view only)" on={i.delayedFeed} />
                      <button className={cn(adminButton, "bg-brand ml-auto text-white")}>Save {i.symbol}</button>
                    </div>
                  </ActionForm>
                </details>
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}
