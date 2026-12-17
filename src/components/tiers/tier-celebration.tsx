"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { PartyPopper, X } from "lucide-react";
import { TierBadge } from "./tier-badge";
import { buttonClasses } from "@/components/ui/button";
import { dismissTierCelebration } from "@/app/(app)/rewards/actions";

/** One-time "You're now Gold" pop-up. Closing it records that it was seen. */
export function TierCelebration({
  level,
  name,
  slug,
  benefits,
}: {
  level: number;
  name: string;
  slug: string;
  benefits: string[];
}) {
  const [open, setOpen] = useState(true);
  const [, start] = useTransition();
  // Rendered into <body> so no page element can sit above the dialog.
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  if (!open || !mounted) return null;
  const close = () => {
    setOpen(false);
    start(() => dismissTierCelebration(level));
  };
  return createPortal(
    <div
      className="fixed inset-0 z-[100] grid place-items-center bg-black/55 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tier-up-title"
      data-testid="tier-celebration"
      onKeyDown={(e) => e.key === "Escape" && close()}
    >
      <div className="glass animate-fade-up relative w-full max-w-md rounded-[var(--radius-card)] p-6 sm:p-8">
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          className="absolute top-3 right-3 grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-surface-strong hover:text-fg"
        >
          <X className="h-5 w-5" />
        </button>
        <span className="bg-brand mx-auto grid h-14 w-14 place-items-center rounded-2xl text-white shadow-[0_8px_30px_-8px_var(--glow-violet)]">
          <PartyPopper className="h-7 w-7" />
        </span>
        <h2 id="tier-up-title" className="mt-4 text-center text-2xl font-semibold tracking-tight">
          You&apos;re now {name}
        </h2>
        <div className="mt-2 flex justify-center">
          <TierBadge level={level} name={name} size="md" />
        </div>
        <p className="mt-4 text-sm font-medium">Here&apos;s what you unlocked:</p>
        <ul className="mt-2 space-y-1.5 text-sm text-muted">
          {benefits.map((b) => (
            <li key={b} className="flex gap-2">
              <span className="text-accent">•</span>
              <span>{b}</span>
            </li>
          ))}
        </ul>
        <div className="mt-6 flex flex-col gap-2">
          <Link href={`/rewards/tiers/${slug}`} onClick={close} className={buttonClasses()} autoFocus>
            See full terms &amp; benefits
          </Link>
          <button type="button" onClick={close} className={buttonClasses({ variant: "secondary" })}>
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
