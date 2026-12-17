import Link from "next/link";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/rewards", label: "Overview" },
  { href: "/rewards/referrals", label: "My referrals" },
  { href: "/rewards/tiers", label: "Tiers & benefits" },
  { href: "/rewards/leaderboard", label: "Leaderboard" },
];

/** Tabs across the Rewards pages. */
export function RewardsNav({ current }: { current: string }) {
  return (
    <nav aria-label="Rewards" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
      <ul className="flex w-max gap-2">
        {TABS.map((t) => (
          <li key={t.href}>
            <Link
              href={t.href}
              aria-current={current === t.href ? "page" : undefined}
              className={cn(
                "inline-flex h-9 items-center rounded-full border px-4 text-sm font-medium whitespace-nowrap transition-colors",
                current === t.href
                  ? "border-transparent bg-fg text-bg"
                  : "border-line bg-surface text-muted hover:text-fg",
              )}
            >
              {t.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
