import { Award, Crown, Gem, Medal } from "lucide-react";
import { cn } from "@/lib/utils";

/** Colours per tier level (0 Bronze, 1 Silver, 2 Gold, 3 Platinum); names come from settings. */
const STYLES = [
  "bg-[#b4693a]/15 text-[#c67a45] ring-[#c67a45]/35",
  "bg-slate-400/15 text-slate-500 ring-slate-400/40 dark:text-slate-300",
  "bg-amber-400/15 text-amber-600 ring-amber-400/40 dark:text-amber-300",
  "bg-gradient-to-r from-violet-500/20 to-sky-400/20 text-violet-600 ring-violet-400/40 dark:text-violet-200",
] as const;
const ICONS = [Medal, Award, Crown, Gem] as const;

export function tierTone(level: number) {
  return STYLES[Math.max(0, Math.min(3, level))];
}

/** Small pill: icon + tier name. */
export function TierBadge({
  level,
  name,
  size = "sm",
  className,
}: {
  level: number;
  name: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const Icon = ICONS[Math.max(0, Math.min(3, level))];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full font-semibold whitespace-nowrap ring-1",
        size === "sm" && "px-2 py-0.5 text-xs",
        size === "md" && "px-3 py-1 text-sm",
        size === "lg" && "gap-1.5 px-4 py-1.5 text-base",
        tierTone(level),
        className,
      )}
      data-testid="tier-badge"
      data-level={level}
    >
      <Icon className={size === "lg" ? "h-4 w-4" : "h-3.5 w-3.5"} aria-hidden />
      {name}
    </span>
  );
}
