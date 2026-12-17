"use client";

import { useActionState } from "react";
import { FormMessage } from "@/components/ui/form";
import { buttonClasses } from "@/components/ui/button";
import { setLeaderboardOptOut } from "../actions";

/** Show or hide me on the monthly leaderboard. */
export function OptOutForm({ optedOut }: { optedOut: boolean }) {
  const [state, action, pending] = useActionState(setLeaderboardOptOut, undefined);
  return (
    <form action={action} className="space-y-3" data-testid="optout-form">
      <FormMessage state={state} />
      <label className="flex cursor-pointer items-start gap-3 text-sm">
        <input
          type="checkbox"
          name="optOut"
          defaultChecked={optedOut}
          className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer rounded accent-[var(--accent-violet)]"
        />
        <span>
          <span className="font-medium">Hide me from the referral leaderboard</span>
          <span className="block text-muted">
            Hidden members aren&apos;t ranked and can&apos;t win monthly prizes. Your own referral rewards still apply.
          </span>
        </span>
      </label>
      <button className={buttonClasses({ variant: "secondary", size: "sm" })} disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </button>
    </form>
  );
}
