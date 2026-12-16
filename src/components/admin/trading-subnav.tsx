"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/admin/trading", label: "Overview" },
  { href: "/admin/trading/accounts", label: "Accounts" },
  { href: "/admin/trading/positions", label: "Open positions" },
  { href: "/admin/trading/orders", label: "Pending orders" },
  { href: "/admin/trading/trades", label: "Closed trades" },
  { href: "/admin/trading/instruments", label: "Instruments" },
  { href: "/admin/trading/settings", label: "Settings" },
];

export function TradingSubnav({ canManage }: { canManage: boolean }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Trading management" className="flex flex-wrap gap-2">
      {LINKS.filter(
        (l) => canManage || !["/admin/trading/instruments", "/admin/trading/settings"].includes(l.href),
      ).map((l) => {
        const active = l.href === "/admin/trading" ? pathname === l.href : pathname.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "rounded-full border px-3 py-1.5 text-sm transition-colors",
              active ? "border-accent/50 bg-surface-strong text-fg" : "border-line text-muted hover:text-fg",
            )}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
