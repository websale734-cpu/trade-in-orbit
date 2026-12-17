import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Bell,
  BellRing,
  CandlestickChart,
  ChevronRight,
  Gift,
  Globe,
  KeyRound,
  LifeBuoy,
  MessageCircle,
  Repeat,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { PageHeader, PageStack, Panel } from "@/components/app/ui";
import { LanguageSwitcher } from "@/components/i18n/language-switcher";
import { requireUser } from "@/server/auth/dal";
import { getDictionary } from "@/i18n/server";
import { tierStatus } from "@/server/tiers";
import { TierBadge } from "@/components/tiers/tier-badge";
import { TierProgress } from "@/components/tiers/tier-progress";

export const metadata: Metadata = { title: "More" };

const GROUPS = [
  {
    title: "Money",
    items: [
      { href: "/accounts", label: "Accounts", hint: "Balances and transfers", icon: Wallet },
      { href: "/deposit", label: "Deposit", hint: "Card, bank or crypto", icon: ArrowDownToLine },
      { href: "/withdraw", label: "Withdraw", hint: "To your bank or wallet", icon: ArrowUpFromLine },
    ],
  },
  {
    title: "Tools",
    items: [
      {
        href: "/trading",
        label: "Trading terminal",
        hint: "Practise trading with simulated money",
        icon: CandlestickChart,
      },
      { href: "/recurring", label: "Recurring buys", hint: "Buy on a schedule", icon: Repeat },
      { href: "/alerts", label: "Price alerts", hint: "Get notified at your price", icon: BellRing },
      { href: "/rewards", label: "Rewards", hint: "Referrals, tiers and leaderboard", icon: Gift },
      { href: "/settings/api", label: "API keys", hint: "For advanced traders", icon: KeyRound },
    ],
  },
  {
    title: "Account",
    items: [
      { href: "/settings/security", label: "Security", hint: "Password, 2FA, sessions", icon: ShieldCheck },
      { href: "/notifications", label: "Notifications", hint: "Alerts and push", icon: Bell },
      { href: "/support", label: "Support", hint: "Chat and tickets", icon: MessageCircle },
      { href: "/help", label: "Help centre", hint: "FAQs and contact", icon: LifeBuoy },
    ],
  },
];

export default async function MorePage() {
  const { user } = await requireUser("/more");
  const [dict, tier] = await Promise.all([getDictionary(), tierStatus(user.id)]);
  const initials = user.name
    .split(/s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <PageStack>
      <PageHeader title="More" subtitle="Everything else in one place: money tools, settings and help." />
      <Panel aria-label="Profile">
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] md:items-center">
          <div className="flex min-w-0 items-center gap-4" data-testid="profile-card">
            <span className="bg-brand grid h-14 w-14 shrink-0 place-items-center rounded-full text-lg font-semibold text-white">
              {initials}
            </span>
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-2">
                <span className="truncate text-lg font-semibold">{user.name}</span>
                <TierBadge level={tier.level} name={tier.tier.name} />
              </span>
              <span className="block truncate text-sm text-muted">{user.email}</span>
            </span>
          </div>
          <TierProgress status={tier} compact />
        </div>
      </Panel>
      <div className="grid gap-4 sm:gap-6 md:grid-cols-2 xl:grid-cols-3">
        {GROUPS.map((g) => (
          <Panel key={g.title} title={g.title} bodyClassName="-mx-3">
            <ul className="space-y-1">
              {g.items.map((i) => (
                <li key={i.href}>
                  <Link
                    href={i.href}
                    className="flex items-center gap-3 rounded-xl px-3 py-3 transition-colors hover:bg-surface-strong"
                  >
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-surface-strong">
                      <i.icon className="h-[18px] w-[18px] text-accent" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{i.label}</span>
                      <span className="block truncate text-xs text-muted sm:text-sm">{i.hint}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-subtle" />
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
        ))}
        <Panel title="Preferences">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="flex items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-surface-strong">
                <Globe className="h-[18px] w-[18px] text-accent" />
              </span>
              <span className="font-medium">{dict.common.language}</span>
            </span>
            <LanguageSwitcher />
          </div>
        </Panel>
      </div>
    </PageStack>
  );
}
