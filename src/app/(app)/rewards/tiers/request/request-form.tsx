"use client";

import { useActionState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { FormMessage, SubmitButton, inputClasses } from "@/components/ui/form";
import { requestPlatinum } from "../../actions";
import { cn } from "@/lib/utils";

/** Pre-filled from the signed-in account; only the message is typed. */
export function RequestForm({ name, email, accountId, tierName }: { name: string; email: string; accountId: string; tierName: string }) {
  const [state, action] = useActionState(requestPlatinum, undefined);
  if (state?.message === "sent")
    return (
      <div className="flex flex-col items-start gap-3" role="status" data-testid="request-sent">
        <CheckCircle2 className="h-8 w-8 text-up" />
        <p className="font-semibold">Request sent</p>
        <p className="text-sm text-muted">
          Our team will review your {tierName} request and email you at {email} with the decision.
        </p>
        <Link href="/rewards/tiers" className="text-sm font-semibold text-accent hover:underline">
          Back to Tiers &amp; benefits
        </Link>
      </div>
    );
  const fe = state?.fieldErrors ?? {};
  const ro = cn(inputClasses, "bg-surface-strong text-muted");
  return (
    <form action={action} className="space-y-4" data-testid="request-form">
      <FormMessage state={state} />
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">Name</span>
          <input value={name} readOnly className={ro} aria-readonly />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">Email</span>
          <input value={email} readOnly className={ro} aria-readonly />
        </label>
      </div>
      <label className="block">
        <span className="mb-1.5 block text-sm font-medium">Trade In Orbit account ID</span>
        <input value={accountId} readOnly className={cn(ro, "font-mono")} aria-readonly />
      </label>
      <label className="block">
        <span className="mb-1.5 block text-sm font-medium">Message</span>
        <textarea
          name="message"
          rows={6}
          required
          minLength={10}
          maxLength={3000}
          defaultValue={state?.values?.message}
          aria-invalid={!!fe.message}
          placeholder={`Tell us why you'd like ${tierName} membership.`}
          className={cn(inputClasses, "h-auto py-3")}
        />
        {fe.message && <p className="mt-1.5 text-sm text-down">{fe.message}</p>}
      </label>
      <p className="text-xs text-subtle">
        Name, email and account ID come from your account. To change them, contact support.
      </p>
      <SubmitButton>Send request</SubmitButton>
    </form>
  );
}
