"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { inputClasses } from "@/components/ui/form";
import { TierBadge } from "@/components/tiers/tier-badge";
import { isReferralCodeFormat } from "@/lib/tiers";
import { fmt } from "@/i18n/format";
import { cn } from "@/lib/utils";

type Check = { state: "idle" | "checking" | "valid" | "invalid"; name?: string; tier?: string; level?: number };

type Labels = {
  referral: string;
  referralHint: string;
  referralSkip: string;
  referralAdd: string;
  referralChecking: string;
  referralValid: string;
  referralInvalid: string;
};

/**
 * Optional referral code on sign-up, checked as it's typed. "Skip" hides and
 * clears it; the server validates the code again on submit.
 */
export function ReferralField({ initial, error, t }: { initial: string; error?: string; t: Labels }) {
  const [open, setOpen] = useState(true);
  const [code, setCode] = useState(initial);
  const [check, setCheck] = useState<Check>({ state: "idle" });
  const clean = code.trim().toUpperCase();

  useEffect(() => {
    if (!open || clean.length === 0) return;
    if (!isReferralCodeFormat(clean)) {
      const id = setTimeout(() => setCheck({ state: clean.length >= 8 ? "invalid" : "idle" }), 0);
      return () => clearTimeout(id);
    }
    const ctrl = new AbortController();
    const id = setTimeout(async () => {
      setCheck({ state: "checking" });
      try {
        const res = await fetch(`/api/referral/check?code=${encodeURIComponent(clean)}`, { signal: ctrl.signal });
        const j = (await res.json()) as { valid: boolean; name?: string; tier?: string; level?: number };
        setCheck(j.valid ? { state: "valid", name: j.name, tier: j.tier, level: j.level } : { state: "invalid" });
      } catch {
        if (!ctrl.signal.aborted) setCheck({ state: "idle" });
      }
    }, 350);
    return () => {
      clearTimeout(id);
      ctrl.abort();
    };
  }, [clean, open]);

  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-sm font-medium text-accent hover:underline"
        data-testid="referral-add"
      >
        {t.referralAdd}
      </button>
    );

  const shown = clean.length === 0 ? { state: "idle" as const } : check;
  const invalid = shown.state === "invalid" || (!!error && shown.state !== "valid");
  return (
    <div data-testid="referral-field">
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <label htmlFor="referralCode" className="text-sm font-medium">
          {t.referral}
        </label>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setCode("");
            setCheck({ state: "idle" });
          }}
          className="rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted hover:text-fg"
          data-testid="referral-skip"
        >
          {t.referralSkip}
        </button>
      </div>
      <input
        id="referralCode"
        name="referralCode"
        value={code}
        onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8))}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={8}
        placeholder="ABCD2345"
        aria-invalid={invalid}
        aria-describedby="referralCode-status"
        className={cn(inputClasses, "font-mono tracking-widest uppercase")}
      />
      <div id="referralCode-status" aria-live="polite" className="mt-1.5 min-h-5 text-sm">
        {shown.state === "checking" ? (
          <span className="inline-flex items-center gap-1.5 text-muted">
            <Loader2 className="h-4 w-4 animate-spin" /> {t.referralChecking}
          </span>
        ) : shown.state === "valid" ? (
          <span className="inline-flex flex-wrap items-center gap-1.5 text-up" data-testid="referral-valid">
            <CheckCircle2 className="h-4 w-4" />
            {/* "Referred by Jane D. —" followed by the tier badge */}
            {fmt(t.referralValid, { name: shown.name ?? "", tier: "" }).trim()}
            <TierBadge level={shown.level ?? 0} name={shown.tier ?? ""} />
          </span>
        ) : invalid ? (
          <span className="inline-flex items-center gap-1.5 text-down" data-testid="referral-invalid">
            <XCircle className="h-4 w-4" /> {error ?? t.referralInvalid}
          </span>
        ) : (
          <span className="text-xs text-muted">{t.referralHint}</span>
        )}
      </div>
    </div>
  );
}
