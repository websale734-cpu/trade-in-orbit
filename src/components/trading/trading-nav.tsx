"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { segmentedItem, segmentedWrap } from "@/components/app/ui";

const LINKS = [
  { href: "/trading", label: "Terminal" },
  { href: "/trading/account", label: "Account & statements" },
  { href: "/trading/calendar", label: "Calendar & news" },
  { href: "/trading/rules", label: "Trading rules" },
];

/** Sub-navigation of the simulated trading section. */
export function TradingNav() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Trading"
      className="max-w-full [scrollbar-width:none] overflow-x-auto [&::-webkit-scrollbar]:hidden"
    >
      <div className={segmentedWrap}>
        {LINKS.map((l) => {
          const active = l.href === "/trading" ? pathname === "/trading" : pathname.startsWith(l.href);
          return (
            <Link
              key={l.href}
              href={l.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                segmentedItem,
                "px-3 sm:px-4",
                active ? "bg-surface-strong text-fg" : "text-muted hover:text-fg",
              )}
            >
              {l.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
