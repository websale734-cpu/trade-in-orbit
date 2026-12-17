"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/admin/referrals", label: "Referral report" },
  { href: "/admin/referrals/settings", label: "Tiers & program" },
  { href: "/admin/referrals/leaderboard", label: "Leaderboard" },
  { href: "/admin/referrals/requests", label: "Tier requests" },
];

export function ReferralsSubnav({ pendingRequests }: { pendingRequests: number }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Referrals & tiers" className="flex flex-wrap gap-2">
      {LINKS.map((l) => {
        const active = l.href === "/admin/referrals" ? pathname === l.href : pathname.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors",
              active ? "border-accent/50 bg-surface-strong text-fg" : "border-line text-muted hover:text-fg",
            )}
          >
            {l.label}
            {l.href.endsWith("/requests") && pendingRequests > 0 && (
              <span className="rounded-full bg-warn/20 px-1.5 text-xs font-bold text-warn">{pendingRequests}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
