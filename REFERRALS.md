# Referrals, account tiers and the referral leaderboard

Customers invite friends with a referral code, move up four account tiers as their approved deposits grow, and compete on a monthly referral leaderboard. **Every bonus is a trading-fee discount**: never cash, never withdrawable. Nothing in this feature creates, edits or moves any deposit, balance or transaction.

Admin: **Admin → Referrals & tiers** (Admin and Super admin, permission `referrals.manage`). Customer: **More → Rewards** (`/rewards`).

## Referral codes

- Every customer has one 8-character code and a share link (`/r/CODE`), shown on the dashboard and on Rewards with copy buttons. Codes are created at sign-up (existing customers were given one by the migration).
- The sign-up form has an optional **Referral code** field with **Skip**. The code is checked as it's typed (`/api/referral/check`, rate-limited) and shows only the referrer's display name and tier ("Referred by Jane D. — Gold"). A referral link pre-fills it.
- A customer can be referred once. The referral can't be changed or deleted afterwards (database triggers on `referrals` and `users.referred_by_id`), and a customer can't refer themselves (check constraint).
- **Duplicate accounts.** At sign-up and again when the referral qualifies, the two accounts are compared: same browser (a random first-party cookie, stored only as a keyed hash in `user_devices`), same mailbox (ignoring `+tags` and Gmail dots), same phone, or a shared withdrawal wallet. Crypto deposits go to the platform's shared wallets, so they can't identify a sender. A match **blocks the referral** (no bonus, no leaderboard count, listed under Blocked referrals in admin). The new account itself works normally.

## Bonuses (fee discounts)

| Who                          | When                                                             | Default                                   |
| ---------------------------- | ---------------------------------------------------------------- | ----------------------------------------- |
| New customer (welcome bonus) | Signs up with a valid code                                       | 50% off trading fees for 30 days          |
| Referrer (referral reward)   | The friend is verified (KYC approved) **and** a first real deposit is approved | 25% off for 30 days per qualified friend |
| Leaderboard winners          | When the month closes                                            | #1 no trading fees, #2 and #3 50% off, for 30 days |

- Percentages depend on the **referrer's tier** (higher tiers give and earn more), set per tier in admin. Durations, prizes and the on/off switches are under **Tiers & program**.
- Discounts don't stack: the customer gets the single best one (tier discount or an active bonus). Each referral reward adds its own window, starting when the previous one ends.
- Every bonus is a row in `fee_discount_grants` (append-only) plus an audit-log row (actor "System" for automatic ones). Every trade that used a discount records `feeDiscountPct` and its source on the trade's ledger entry. Demo and simulated trading never get discounts.
- The earlier USDT cash referral bonus is retired. Bonuses already paid stay in the ledger and in `referral_rewards`.

## Account tiers

- **Bronze, Silver, Gold, Platinum.** Everyone starts at Bronze. Defaults: Silver from $100,000, Gold from $250,000, Platinum from $500,000.
- The tier comes from the customer's **total approved real deposits**: crypto deposits they submitted and staff approved, each valued in USD at approval (`deposits.usd_value`; older deposits are valued at the price when they were approved, filled in automatically). Simulated money, demo balances, sandbox deposits, admin credits and bonuses never count. Withdrawals don't lower a tier.
- Upgrades are automatic when a deposit is approved, recorded in `tier_changes` (append-only). The customer gets an email and a bell notification ("You're now Gold — here's what you unlocked") and a one-time pop-up on the dashboard.
- Benefits per tier: trading-fee discount, withdrawal review priority (higher tiers are listed first in **Withdrawals**), support priority (higher tiers first in **Support inbox → Needs reply**), and bigger referral discounts. Names, thresholds, discounts, texts, extra benefit lines and the full terms are all editable per tier. The default terms are a starting point: have them reviewed before launch.
- **Manual override** (customer's admin page → Referrals & tier): set any tier or go back to automatic, with a required reason. Logged in the tier history and the audit log with the administrator and time.

## Profiles and Platinum requests

- A referred customer can open **Your referrer** (`/rewards/referrer`): display name ("Jane D.") and tier badge only. On the referrer's admin page, staff can switch on showing their **real** join date and **real** verified-referral count; these values can only be shown or hidden, never edited.
- **Request Platinum membership** (Tiers & benefits, the tier page and the referrer profile): the customer's name, account ID and email come from their account, plus a message. It's emailed to the support inbox (reply goes to the customer) and listed under **Tier requests** with their real deposit history. **Approve** (note required) sets Platinum as a logged override; **Decline** keeps the tier. The customer is emailed and notified either way.

## Leaderboard

- Top 10 by referrals that **qualified during the month** (UTC), from the `referrals` table only: rankings can't be edited by hand. Ties go to whoever got there first. Display name and tier badge only.
- Customers can hide themselves (My referrals). Hidden customers aren't ranked and can't win prizes.
- Empty places say "Your name could be here — invite friends to win"; names are never made up.
- Dashboard banner cycles through the top 10 (pauses on hover, still for reduced motion); the full page is `/rewards/leaderboard` with the prizes.
- Admin: live standings, **Disqualify** with a logged reason (that month only, before it closes), and past winners. A month closes once, on the first view or cron run after it ends (`leaderboard_months`, `leaderboard_winners`, append-only); prizes are granted then. Months before December 2026 are never closed.

## Going live

1. Apply the migration `20261217120000_referrals_tiers` (`npm run db:deploy`). It also gives every existing customer a referral code and records existing referrals (qualified if the friend is already verified and has an approved deposit). No balances are changed.
2. Review the tiers, terms and prizes in **Admin → Referrals & tiers → Tiers & program**.
3. Optional: the cron job `/api/cron/process` also closes the leaderboard month and values older deposits; without it, both happen on the next page view.

Before launching publicly, check the rules for promoting crypto services where your customers live. Some regulators (for example the UK FCA) restrict refer-a-friend incentives for cryptoassets.

## Testing

- Unit: `npx vitest run tests/unit/tiers.test.ts` (tier thresholds, discount choice, leaderboard ranking, privacy name, duplicate mailbox).
- Integration (local or development database only, like the trading test):

  ```bash
  DATABASE_URL="<dev pooled URL>" SESSION_SECRET=... DATA_ENCRYPTION_KEY=... EMAIL_PROVIDER=console \
  REF_TEST_ALLOW_DB=<dev project ref> \
  npx tsx --require ./tests/server-only-hook.cjs tests/referrals.integration.ts
  ```
