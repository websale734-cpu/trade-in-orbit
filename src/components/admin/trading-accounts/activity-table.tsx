"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus } from "lucide-react";
import { FormMessage } from "@/components/ui/form";
import { LocalTime } from "@/components/ui/local-time";
import { adminButton, adminInput } from "@/components/admin/styles";
import { addActivity, correctActivity } from "@/app/admin/trading-accounts/actions";
import { ACTIVITY_KINDS, ADDABLE_KINDS, type AddableKind } from "@/lib/sim/activity";
import type { StatementLine } from "@/server/sim/reports";
import { cn } from "@/lib/utils";
import { usd, tone } from "./use-admin-metrics";

/**
 * Account activity of the customer's simulated account, exactly as the
 * customer sees it, with Add activity and per-record Edit. Editing posts a
 * correction: the original record stays, the difference (if any) is its own
 * line, and the reason is shown to the customer.
 */
export function ActivityTable({
  userId,
  lines,
  canAdjust,
}: {
  userId: string;
  lines: StatementLine[];
  canAdjust: boolean;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const done = (msg: string) => {
    setAdding(false);
    setEditing(null);
    setNotice(msg);
    router.refresh();
  };
  const rows = [...lines].reverse();

  return (
    <div className="space-y-3">
      {canAdjust && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setAdding((v) => !v);
              setEditing(null);
            }}
            className={cn(adminButton, adding ? "bg-surface-strong" : "bg-brand text-white")}
            data-testid="add-activity"
          >
            <Plus className="h-4 w-4" /> {adding ? "Cancel" : "Add activity"}
          </button>
          {notice && !adding && !editing && (
            <p role="status" className="rounded-lg bg-up/10 px-3 py-2 text-sm text-up" data-testid="activity-notice">
              {notice}
            </p>
          )}
        </div>
      )}
      {adding && <AddActivityForm userId={userId} onCancel={() => setAdding(false)} onDone={done} />}

      {rows.length === 0 ? (
        <p className="text-sm text-muted">No activity in this period.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-sm" data-testid="admin-activity">
            <thead className="text-left text-xs text-subtle uppercase">
              <tr className="border-b border-line">
                <th className="py-2 pr-4 font-medium">Date &amp; time</th>
                <th className="py-2 pr-4 font-medium">Type</th>
                <th className="py-2 pr-4 font-medium">Description</th>
                <th className="py-2 pr-4 text-right font-medium">Amount</th>
                <th className="py-2 pr-4 text-right font-medium">Balance after</th>
                <th className="py-2 pr-4 font-medium">Reference</th>
                <th className="py-2 pr-4 font-medium">Status</th>
                <th className="py-2 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((l) => {
                const editable = canAdjust && !l.trading && l.activityKind !== "correction";
                return (
                  <tr key={`${l.reference}-${l.at}`} className="align-top" data-ref={l.ref}>
                    <td className="py-2 pr-4 text-xs whitespace-nowrap">
                      <LocalTime date={l.at} />
                    </td>
                    <td className="py-2 pr-4 text-xs font-medium whitespace-nowrap">{l.kind}</td>
                    <td className="max-w-[22rem] py-2 pr-4">
                      <span className="break-words">{l.description}</span>
                      {l.reason && <span className="block text-xs text-subtle">Reason: {l.reason}</span>}
                      {l.correction && (
                        <span className="block text-xs text-subtle">
                          {l.correctedAmount !== l.amount && <>Amount corrected to {usd(l.correctedAmount)}. </>}
                          {l.originalDescription && <>Originally &ldquo;{l.originalDescription}&rdquo;. </>}
                          Reason: {l.correction.reason}
                        </span>
                      )}
                      {editing === l.reference && (
                        <CorrectForm userId={userId} line={l} onCancel={() => setEditing(null)} onDone={done} />
                      )}
                    </td>
                    <td className={cn("tabular py-2 pr-4 text-right font-medium", tone(l.amount))}>
                      {l.amount > 0 ? "+" : ""}
                      {usd(l.amount)}
                    </td>
                    <td className="tabular py-2 pr-4 text-right">{usd(l.balance)}</td>
                    <td className="py-2 pr-4 font-mono text-xs">{l.ref}</td>
                    <td className="py-2 pr-4 text-xs">
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 font-semibold",
                          l.status === "Completed" ? "bg-up/10 text-up" : "bg-warn/15 text-warn",
                        )}
                      >
                        {l.status}
                      </span>
                    </td>
                    <td className="py-2 text-right">
                      {editable && editing !== l.reference && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(l.reference);
                            setAdding(false);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-surface-strong px-3 py-1.5 text-xs font-semibold"
                          data-testid={`edit-activity-${l.ref}`}
                        >
                          <Pencil className="h-3 w-3" /> Edit
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-subtle">
        Profit, loss and commission lines are trading results and can&apos;t be edited; use a trade correction (Realised
        profit/loss → Correct). Records carry the time they were made and can&apos;t be backdated.
      </p>
    </div>
  );
}

function useDone(state: { message?: string } | undefined, onDone: (msg: string) => void) {
  useEffect(() => {
    if (state?.message) onDone(state.message);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
}

function AddActivityForm({
  userId,
  onCancel,
  onDone,
}: {
  userId: string;
  onCancel: () => void;
  onDone: (msg: string) => void;
}) {
  const [state, action, pending] = useActionState(addActivity, undefined);
  const [kind, setKind] = useState<AddableKind>("credit");
  useDone(state, onDone);
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (pending) e.preventDefault();
      }}
      className={cn("max-w-2xl space-y-3 rounded-xl border border-accent/40 p-4", pending && "opacity-60")}
      data-testid="add-activity-form"
    >
      <h3 className="text-sm font-semibold">Add activity</h3>
      <FormMessage state={state} />
      <input type="hidden" name="userId" value={userId} />
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block">
          <span className="mb-1 block text-xs text-muted">Type</span>
          <select
            name="kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as AddableKind)}
            className={adminInput}
          >
            {ADDABLE_KINDS.map((k) => (
              <option key={k} value={k}>
                {ACTIVITY_KINDS[k]}
              </option>
            ))}
          </select>
        </label>
        {kind === "adjustment" ? (
          <label className="block">
            <span className="mb-1 block text-xs text-muted">Direction</span>
            <select name="direction" className={adminInput} defaultValue="credit">
              <option value="credit">Add money (+)</option>
              <option value="debit">Remove money (−)</option>
            </select>
          </label>
        ) : (
          <p className="self-end pb-2 text-xs text-muted">
            {kind === "credit" || kind === "funding" ? "Adds to the balance (+)" : "Takes from the balance (−)"}
          </p>
        )}
        <label className="block">
          <span className="mb-1 block text-xs text-muted">Amount (simulated USD)</span>
          <input name="amount" className={adminInput} inputMode="decimal" required />
        </label>
      </div>
      <label className="block">
        <span className="mb-1 block text-xs text-muted">Description (shown to the customer)</span>
        <input name="description" className={adminInput} required minLength={3} maxLength={160} />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs text-muted">Adjustment reason (internal, required)</span>
        <input name="reason" className={adminInput} required minLength={5} maxLength={500} />
      </label>
      <p className="text-xs text-subtle">
        Recorded now, with today&apos;s date and time, as simulated money. It appears on the customer&apos;s Account
        activity and statements with a reference and the resulting balance.
      </p>
      <div className="flex gap-2">
        <button className={cn(adminButton, "bg-brand text-white")} disabled={pending}>
          {pending ? "Saving…" : "Save changes"}
        </button>
        <button type="button" onClick={onCancel} className={cn(adminButton, "bg-surface-strong")}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function CorrectForm({
  userId,
  line,
  onCancel,
  onDone,
}: {
  userId: string;
  line: StatementLine;
  onCancel: () => void;
  onDone: (msg: string) => void;
}) {
  const [state, action, pending] = useActionState(correctActivity, undefined);
  useDone(state, onDone);
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (pending) e.preventDefault();
      }}
      className={cn("mt-2 space-y-2 rounded-xl border border-accent/40 p-3", pending && "opacity-60")}
      data-testid="correct-activity-form"
    >
      <p className="text-xs font-semibold">Correct ref {line.ref}</p>
      <FormMessage state={state} />
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="entryId" value={line.reference} />
      <label className="block">
        <span className="mb-1 block text-xs text-muted">
          Amount ({line.correctedAmount < 0 || line.amount < 0 ? "debit" : "credit"}, size only)
        </span>
        <input
          name="amount"
          defaultValue={Math.abs(line.correctedAmount).toFixed(2)}
          className={cn(adminInput, "h-9 text-sm")}
          inputMode="decimal"
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs text-muted">Description</span>
        <input
          name="description"
          defaultValue={line.description}
          className={cn(adminInput, "h-9 text-sm")}
          maxLength={160}
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs text-muted">Reason for the correction (shown to the customer)</span>
        <input name="reason" className={cn(adminInput, "h-9 text-sm")} required minLength={5} maxLength={300} />
      </label>
      <div className="flex gap-2">
        <button className={cn(adminButton, "bg-brand h-9 text-white")} disabled={pending}>
          {pending ? "Saving…" : "Save changes"}
        </button>
        <button type="button" onClick={onCancel} className={cn(adminButton, "h-9 bg-surface-strong")}>
          Cancel
        </button>
      </div>
    </form>
  );
}
