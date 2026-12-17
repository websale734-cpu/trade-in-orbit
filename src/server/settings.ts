import "server-only";
import { z } from "zod";
import { db } from "./db";
import { CANDLE_TIMEFRAMES } from "./market-data/types";
import { DEFAULT_TIERS } from "@/config/tiers";
import { DEPOSIT_FEES_BPS, KYC_LIMITS, NETWORK_FEES, TRADE_FEES_BPS, WITHDRAWAL_FEES } from "@/config/funding";

/**
 * Admin-editable platform settings.
 *
 * Each section is validated with Zod on write AND on read (a malformed row
 * falls back to the defaults rather than breaking checkout). The defaults
 * live in src/config/funding.ts and seed a fresh install. Reads are cached for
 * 15 seconds per server instance, so an admin change takes effect within that time.
 */
const bps = z.number().int().min(0).max(5_000);
const money = z.number().min(0).max(1_000_000_000);
const pct = z.number().int().min(0).max(100);
const days = z.number().int().min(1).max(366);

export const settingsSchemas = {
  fees: z.object({
    tradeBps: z.object({ instant: bps, maker: bps, taker: bps }),
    depositBps: z.object({ BANK: bps, CARD: bps, MOBILE_MONEY: bps, CRYPTO: bps }),
    withdrawal: z.object({
      BANK: z.object({ flat: money, bps }),
      CARD: z.object({ flat: money, bps }),
      MOBILE_MONEY: z.object({ flat: money, bps }),
    }),
    network: z.record(z.string(), z.object({ fee: z.string().regex(/^\d+(\.\d+)?$/), network: z.string().min(1) })),
  }),
  limits: z.record(
    z.string().regex(/^\d$/),
    z.object({ depositDaily: money, withdrawDaily: money, minDeposit: money }),
  ),
  rewards: z.object({
    /** Variable, admin-set annual rates. Never guaranteed. */
    stakingApyPct: z.record(z.string(), z.number().min(0).max(100)),
  }),
  /**
   * Account tiers, referral discounts and the monthly referral leaderboard
   * (Admin -> Referrals & tiers). Every bonus is a trading-fee discount, never cash.
   */
  tiers: z
    .object({
      levels: z
        .array(
          z.object({
            name: z.string().trim().min(1).max(30),
            minDepositsUsd: money,
            feeDiscountPct: pct,
            referralWelcomePct: pct,
            referralRewardPct: pct,
            withdrawalReview: z.string().trim().min(1).max(120),
            support: z.string().trim().min(1).max(120),
            summary: z.string().trim().max(300),
            benefits: z.array(z.string().trim().min(1).max(200)).max(12),
            terms: z.string().trim().max(10_000),
          }),
        )
        .length(4),
      referral: z.object({
        /** Master switch: new sign-ups can use referral codes and bonuses are granted. */
        enabled: z.boolean(),
        welcomeDays: days,
        rewardDays: days,
      }),
      leaderboard: z.object({
        enabled: z.boolean(),
        /** Prize for rank 1, 2, 3...: percentage off trading fees for a number of days. */
        prizes: z.array(z.object({ pct, days })).max(10),
      }),
    })
    .refine((t) => t.levels[0].minDepositsUsd === 0, { message: "the first tier must start at 0" })
    .refine((t) => t.levels.every((l, i) => i === 0 || l.minDepositsUsd > t.levels[i - 1].minDepositsUsd), {
      message: "each tier needs a higher deposit threshold than the one before",
    }),
  /** Simulated trading terminal (Admin -> Trading -> Settings). */
  trading: z
    .object({
      /** Master switch for opening new positions and orders (closing always works). */
      enabled: z.boolean(),
      /** Chart timeframes offered to customers. */
      timeframes: z.array(z.enum(CANDLE_TIMEFRAMES)).min(1),
      /** Trade durations offered (seconds); the position closes automatically when it elapses. */
      durations: z
        .array(
          z
            .number()
            .int()
            .min(60)
            .max(90 * 86_400),
        )
        .max(20),
      /** Also allow positions without an expiry ("Until closed"). */
      allowNoExpiry: z.boolean(),
      /** Notional value limits per position, in simulated USD. */
      minTradeUsd: money,
      maxTradeUsd: money,
      maxOpenPositions: z.number().int().min(1).max(500),
      maxPendingOrders: z.number().int().min(0).max(500),
      /** Margin level (equity / used margin, %) that triggers a margin-call notice. */
      marginCallPct: z.number().min(0).max(1_000),
      /** Margin level at which positions are closed, biggest loss first. */
      stopOutPct: z.number().min(0).max(1_000),
      pendingOrders: z.boolean(),
      trailingStops: z.boolean(),
      partialClose: z.boolean(),
    })
    .refine((t) => t.maxTradeUsd >= t.minTradeUsd, { message: "maxTradeUsd must be at least minTradeUsd" })
    .refine((t) => t.marginCallPct >= t.stopOutPct, { message: "marginCallPct must be at least stopOutPct" })
    .refine((t) => t.allowNoExpiry || t.durations.length > 0, { message: "offer at least one duration" }),
};

export type Settings = { [K in keyof typeof settingsSchemas]: z.infer<(typeof settingsSchemas)[K]> };
export type SettingsKey = keyof Settings;

export const DEFAULT_SETTINGS: Settings = {
  fees: { tradeBps: TRADE_FEES_BPS, depositBps: DEPOSIT_FEES_BPS, withdrawal: WITHDRAWAL_FEES, network: NETWORK_FEES },
  limits: Object.fromEntries(Object.entries(KYC_LIMITS).map(([k, v]) => [String(k), v])),
  rewards: {
    stakingApyPct: { USDT: 4, ETH: 2.5, SOL: 5, ADA: 2, DOT: 7 },
  },
  tiers: DEFAULT_TIERS,
  trading: {
    enabled: true,
    timeframes: [...CANDLE_TIMEFRAMES],
    durations: [60, 300, 900, 1_800, 3_600, 14_400, 86_400],
    allowNoExpiry: true,
    minTradeUsd: 1,
    maxTradeUsd: 5_000_000,
    maxOpenPositions: 50,
    maxPendingOrders: 50,
    marginCallPct: 100,
    stopOutPct: 50,
    pendingOrders: true,
    trailingStops: true,
    partialClose: true,
  },
};

const TTL_MS = 15_000;
let cache: { value: Settings; expires: number } | null = null;

export async function getSettings(): Promise<Settings> {
  if (cache && cache.expires > Date.now()) return cache.value;
  const rows = await db.platformSetting.findMany();
  const value = { ...DEFAULT_SETTINGS } as Settings;
  for (const row of rows) {
    const key = row.key as SettingsKey;
    const schema = settingsSchemas[key];
    if (!schema) continue;
    const parsed = schema.safeParse(row.value);
    if (parsed.success) (value as Record<string, unknown>)[key] = parsed.data;
    else console.error(`[settings] invalid stored value for ${key}; using defaults`);
  }
  cache = { value, expires: Date.now() + TTL_MS };
  return value;
}

/** Validate and save one section. Returns an error message or null. */
export async function saveSetting<K extends SettingsKey>(
  key: K,
  value: unknown,
  actorId: string,
): Promise<string | null> {
  const parsed = settingsSchemas[key].safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return `${issue.path.join(".") || key}: ${issue.message}`;
  }
  await db.platformSetting.upsert({
    where: { key },
    update: { value: parsed.data as object, updatedById: actorId },
    create: { key, value: parsed.data as object, updatedById: actorId },
  });
  cache = null;
  return null;
}
