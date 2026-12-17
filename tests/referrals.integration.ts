/*
 * Integration test of the referral program, account tiers and the referral
 * leaderboard against a real database. Writes customers, deposits and
 * append-only records that can't be deleted, so it runs only against a local
 * database or a DEVELOPMENT database named in REF_TEST_ALLOW_DB. Never production.
 *
 *   DATABASE_URL=<dev> SESSION_SECRET=... DATA_ENCRYPTION_KEY=... EMAIL_PROVIDER=console \
 *   REF_TEST_ALLOW_DB=<dev project ref> npx tsx --require ./tests/server-only-hook.cjs tests/referrals.integration.ts
 */
import { db } from "@/server/db";
import { adjustBalance, ensureDefaultAccount } from "@/server/ledger";
import { completeDeposit } from "@/server/funding";
import { reviewKyc } from "@/server/admin/kyc";
import { ensureReferralCode } from "@/server/rewards";
import { recordDevice } from "@/server/device";
import {
  attachReferral,
  duplicateSignal,
  lookupReferralCode,
  myReferrals,
  referralReport,
  referrerProfile,
  syncReferral,
} from "@/server/referrals";
import { checkTierUpgrade, feeDiscount, realDepositsUsd, setTierOverride, tierLevels, tierStatus } from "@/server/tiers";
import {
  clearLeaderCache,
  disqualify,
  finalizeMonth,
  leadersFor,
  leaderboardView,
  pastWinners,
} from "@/server/leaderboard";
import { userTradeFees } from "@/server/trading";
import { getSettings } from "@/server/settings";
import { monthKey } from "@/lib/tiers";

{
  const url = process.env.DATABASE_URL ?? "";
  const allow = process.env.REF_TEST_ALLOW_DB ?? "";
  const local = /@(127\.0\.0\.1|localhost)[:/]/.test(url);
  if (!local && !(allow.length >= 8 && url.includes(allow)))
    throw new Error("refusing: use a local database, or name a development database in REF_TEST_ALLOW_DB");
  if (/utowgoychovbbmjkvwcq/.test(url)) throw new Error("refusing: production database");
}

const results: { name: string; ok: boolean; detail?: unknown }[] = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail !== undefined ? `  ${JSON.stringify(detail)}` : ""}`);
};
async function expectError(name: string, fn: () => Promise<unknown>, match: RegExp) {
  try {
    await fn();
    check(name, false, "no error");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    check(name, match.test(msg), msg.slice(0, 160));
  }
}
const run = Date.now().toString(36);
let n = 0;
async function mkUser(tag: string, extra: Record<string, unknown> = {}) {
  const u = await db.user.create({
    data: {
      email: `${tag}-${run}-${n++}@ref.test`,
      name: `Ref ${tag}`,
      passwordHash: "x",
      emailVerifiedAt: new Date(),
      termsAcceptedAt: new Date(),
      termsVersion: "test",
      twoFactorPromptedAt: new Date(),
      ...extra,
    },
  });
  await ensureReferralCode(u.id);
  return db.user.findUniqueOrThrow({ where: { id: u.id } });
}
const device = (tag: string) => `dev-${run}-${tag}`;
async function approveKyc(userId: string, reviewerId: string) {
  const sub = await db.kycSubmission.create({
    data: { userId, documentType: "PASSPORT", documentCountry: "GB" },
  });
  await reviewKyc(sub.id, reviewerId, "APPROVED");
}
async function deposit(userId: string, amount: string, asset = "USDT", sandbox = false) {
  const acct = await ensureDefaultAccount(userId);
  const d = await db.deposit.create({
    data: {
      userId,
      accountId: acct.id,
      method: "CRYPTO",
      assetCode: asset,
      amount,
      fee: "0",
      reference: `REF${run}${n++}`.toUpperCase(),
      network: "TRC20",
      sandbox,
    },
  });
  return completeDeposit(d.id);
}
const entriesOf = (userId: string) => db.journalEntry.count({ where: { userId } });

async function main() {
  const settings = await getSettings();
  check("default tiers loaded", settings.tiers.levels.map((l) => l.name).join() === "Bronze,Silver,Gold,Platinum");
  check("referral program on", settings.tiers.referral.enabled);

  const admin = await mkUser("admin", { role: "ADMIN" });
  const R = await mkUser("referrer");
  await recordDevice(R.id, device("R"));

  // ---- 1. Codes
  check("every user has a code", /^[A-Z2-9]{8}$/.test(R.referralCode ?? ""), R.referralCode);
  const look = await lookupReferralCode(R.referralCode!.toLowerCase());
  check("code lookup: display name + tier only", look?.displayName === "Ref R." && look?.tierName === "Bronze", look);
  check("unknown code is invalid", (await lookupReferralCode("ZZZZ2222")) === null);
  check("malformed code is invalid", (await lookupReferralCode("bad")) === null);
  check("staff codes are invalid", (await lookupReferralCode(admin.referralCode!)) === null);

  // ---- 2. Sign-up with a code
  const A = await mkUser("friend-a");
  await recordDevice(A.id, device("A"));
  const a1 = await attachReferral({ userId: A.id, code: R.referralCode!, deviceHash: device("A") });
  check("referral attached", a1.status === "ok", a1);
  const refA = await db.referral.findUniqueOrThrow({ where: { refereeId: A.id } });
  check("referral pending", refA.status === "PENDING" && refA.referrerId === R.id);
  check("referredById set once", (await db.user.findUniqueOrThrow({ where: { id: A.id } })).referredById === R.id);
  const welcome = await db.feeDiscountGrant.findFirst({ where: { userId: A.id, kind: "REFERRAL_WELCOME" } });
  const days = welcome ? Math.round((welcome.endsAt.getTime() - welcome.startsAt.getTime()) / 86_400_000) : 0;
  check("welcome bonus 50% for 30 days", welcome?.pct === 50 && days === 30, { pct: welcome?.pct, days });
  const dA = await feeDiscount(A.id);
  check("welcome discount applies to fees", dA.pct === 50 && dA.source === "grant", dA);
  const feesA = await userTradeFees(A.id, false);
  const base = settings.fees.tradeBps.instant;
  check("trade fee halved", feesA.instant === Math.round(base * 0.5) && feesA.discountPct === 50, feesA);
  check("demo fees undiscounted", (await userTradeFees(A.id, true)).instant === base);
  check("referral can't be attached twice", (await attachReferral({ userId: A.id, code: R.referralCode! })).status === "already");
  check(
    "welcome bonus audited",
    !!(await db.adminAuditLog.findFirst({ where: { action: "referral.signup", targetId: A.id, actorId: null } })),
  );

  // ---- 3. Permanence (database triggers)
  const other = await mkUser("other");
  await expectError(
    "referrer can't be changed (referrals)",
    () => db.referral.update({ where: { id: refA.id }, data: { referrerId: other.id } }),
    /can't be changed/,
  );
  await expectError(
    "referrer can't be changed (users)",
    () => db.user.update({ where: { id: A.id }, data: { referredById: other.id } }),
    /can't be changed/,
  );
  await expectError("referral can't be deleted", () => db.referral.delete({ where: { id: refA.id } }), /permanent/);
  await expectError(
    "self-referral rejected by the database",
    () => db.referral.create({ data: { referrerId: other.id, refereeId: other.id, code: "X" } }),
    /referrals_not_self_check|check constraint/,
  );
  await expectError(
    "bonus grants are append-only",
    () => db.feeDiscountGrant.update({ where: { id: welcome!.id }, data: { pct: 100 } }),
    /append-only|not allowed|immutable|reject/i,
  );

  // ---- 4. Duplicate accounts: blocked referral, sign-up still works
  const B = await mkUser("same-device");
  const b1 = await attachReferral({ userId: B.id, code: R.referralCode!, deviceHash: device("R") });
  check("same browser as referrer: blocked", b1.status === "blocked" && /browser or device/.test(b1.reason ?? ""), b1);
  check("blocked referral gets no bonus", (await db.feeDiscountGrant.count({ where: { userId: B.id } })) === 0);
  const [rLocal, rDomain] = R.email.split("@");
  const C = await mkUser("mailbox", { email: `${rLocal}+second@${rDomain}` });
  const c1 = await attachReferral({ userId: C.id, code: R.referralCode!, deviceHash: device("C") });
  check("same mailbox as referrer: blocked", c1.status === "blocked" && /email inbox/.test(c1.reason ?? ""), c1);
  check("blocked accounts still exist and work", (await db.user.count({ where: { id: { in: [B.id, C.id] }, status: "ACTIVE" } })) === 2);

  // ---- 5. Qualification: verified + first real deposit
  check("pending before verification", (await syncReferral(A.id)) === "pending");
  await approveKyc(A.id, admin.id);
  let rA = await db.referral.findUniqueOrThrow({ where: { refereeId: A.id } });
  check("verification recorded, still pending", rA.kycApprovedAt !== null && rA.status === "PENDING");
  await deposit(A.id, "50", "USDT", true);
  rA = await db.referral.findUniqueOrThrow({ where: { refereeId: A.id } });
  check("sandbox deposit doesn't qualify", rA.status === "PENDING");
  const entriesR0 = await entriesOf(R.id);
  await deposit(A.id, "250");
  rA = await db.referral.findUniqueOrThrow({ where: { refereeId: A.id } });
  check("verified + deposit: qualified", rA.status === "QUALIFIED" && !!rA.qualifiedAt);
  const reward1 = await db.feeDiscountGrant.findFirst({ where: { userId: R.id, kind: "REFERRAL_REWARD" } });
  check("referrer rewarded 25% for 30 days", reward1?.pct === 25, reward1?.description);
  check("referral reward moved no money", (await entriesOf(R.id)) === entriesR0);
  check("second sync is a no-op", (await syncReferral(A.id)) === "qualified");
  check("still one reward", (await db.feeDiscountGrant.count({ where: { userId: R.id, kind: "REFERRAL_REWARD" } })) === 1);
  const dep = await db.deposit.findFirst({ where: { userId: A.id, sandbox: false }, orderBy: { createdAt: "desc" } });
  check("deposit valued in USD at approval", Number(dep?.usdValue) === 250, dep?.usdValue);

  const D = await mkUser("friend-d");
  await attachReferral({ userId: D.id, code: R.referralCode!, deviceHash: device("D") });
  await deposit(D.id, "10");
  await approveKyc(D.id, admin.id);
  const rewards = await db.feeDiscountGrant.findMany({ where: { userId: R.id, kind: "REFERRAL_REWARD" }, orderBy: { startsAt: "asc" } });
  check("deposit first, then KYC: qualifies too", rewards.length === 2);
  check(
    "second reward window starts when the first ends",
    rewards.length === 2 && rewards[1].startsAt.getTime() === rewards[0].endsAt.getTime(),
  );

  // Same withdrawal wallet as the referrer
  const E = await mkUser("wallet");
  await attachReferral({ userId: E.id, code: R.referralCode!, deviceHash: device("E") });
  const wallet = `TQ${run}SHAREDWALLETADDRESS`;
  for (const uid of [R.id, E.id]) {
    const acct = await ensureDefaultAccount(uid);
    await db.withdrawal.create({
      data: {
        userId: uid,
        accountId: acct.id,
        method: "CRYPTO",
        assetCode: "USDT",
        amount: "1",
        fee: "0",
        destination: { kind: "CRYPTO", address: wallet, network: "TRC20" },
        status: "REJECTED",
      },
    });
  }
  check("shared wallet detected", /withdrawal wallet/.test((await duplicateSignal(R.id, E.id)) ?? ""));
  await approveKyc(E.id, admin.id);
  await deposit(E.id, "20");
  const rE = await db.referral.findUniqueOrThrow({ where: { refereeId: E.id } });
  check("shared wallet: blocked at qualification", rE.status === "BLOCKED", rE.blockedReason);
  check("still two rewards", (await db.feeDiscountGrant.count({ where: { userId: R.id, kind: "REFERRAL_REWARD" } })) === 2);

  const mine = await myReferrals(R.id);
  check(
    "my referrals: statuses",
    mine.filter((m) => m.status === "QUALIFIED").length === 2 && mine.filter((m) => m.status === "BLOCKED").length === 3,
    mine.map((m) => m.statusLabel),
  );
  check("my referrals: short names only", mine.every((m) => /^Ref \w\.$/.test(m.name)), mine[0]?.name);

  // ---- 6. Tiers from approved real deposits
  check("new customer is Bronze", (await tierStatus(R.id)).level === 0);
  const acctR = await ensureDefaultAccount(R.id);
  await adjustBalance({
    actorId: admin.id,
    accountId: acctR.id,
    assetCode: "USDT",
    amount: "900000",
    description: "Test credit",
    label: "Deposit",
    reason: "integration test: admin credit must not count",
  });
  check("admin credits never count", (await realDepositsUsd(R.id)) === 0);
  await deposit(R.id, "100000", "USDT", true);
  check("sandbox deposits never count", (await realDepositsUsd(R.id)) === 0);
  const before = await entriesOf(R.id);
  await deposit(R.id, "100000");
  let sR = await tierStatus(R.id);
  check("$100k approved: Silver", sR.level === 1 && sR.depositsUsd === 100_000, sR.depositsUsd);
  check("progress to Gold", sR.next?.name === "Gold" && sR.remainingUsd === 150_000);
  const auto = await db.tierChange.findFirst({ where: { userId: R.id, source: "AUTO" } });
  check("automatic upgrade recorded", auto?.fromLevel === 0 && auto?.toLevel === 1);
  const rRow = await db.user.findUniqueOrThrow({ where: { id: R.id } });
  check("congratulation sent once (email + bell)", rRow.tierEmailed === 1);
  check(
    "tier-up notification",
    !!(await db.notification.findFirst({ where: { userId: R.id, title: "You're now Silver" } })),
  );
  check("only the deposit's own entry was posted", (await entriesOf(R.id)) === before + 1);
  check("best discount: referral reward 25% beats Silver 10%", (await feeDiscount(R.id)).pct === 25);
  await checkTierUpgrade(R.id);
  check("re-check records nothing new", (await db.tierChange.count({ where: { userId: R.id } })) === 1);
  await deposit(R.id, "400000");
  sR = await tierStatus(R.id);
  check("$500k approved: Platinum", sR.level === 3 && sR.next === null);
  check("Platinum 35% now the best discount", (await feeDiscount(R.id)).pct === 35);
  check("tier list badge", (await tierLevels([R.id, A.id])).get(R.id) === 3);
  const look2 = await lookupReferralCode(R.referralCode!);
  check("code check shows the new tier", look2?.tierName === "Platinum");

  // Higher-tier referrers give and earn more
  const F = await mkUser("friend-f");
  await attachReferral({ userId: F.id, code: R.referralCode!, deviceHash: device("F") });
  const wF = await db.feeDiscountGrant.findFirst({ where: { userId: F.id, kind: "REFERRAL_WELCOME" } });
  check("Platinum referrer gives 75% welcome", wF?.pct === 75, wF?.pct);
  await approveKyc(F.id, admin.id);
  await deposit(F.id, "5");
  const rewardF = await db.feeDiscountGrant.findFirst({ where: { userId: R.id, referralId: { not: null }, pct: 50 } });
  check("Platinum referrer earns 50%", !!rewardF);

  // ---- 7. Manual override
  const entriesBefore = await entriesOf(R.id);
  await expectError(
    "override needs a reason",
    () => setTierOverride({ actorId: admin.id, userId: R.id, level: 1, reason: "no" }),
    /reason/,
  );
  await expectError(
    "override only for customers",
    () => setTierOverride({ actorId: admin.id, userId: admin.id, level: 1, reason: "testing staff" }),
    /customer accounts/,
  );
  const o1 = await setTierOverride({ actorId: admin.id, userId: R.id, level: 1, reason: "Integration test override" });
  check("override applied", o1.before === 3 && o1.after === 1 && (await tierStatus(R.id)).level === 1);
  const oc = await db.tierChange.findFirst({ where: { userId: R.id, source: "OVERRIDE" } });
  check("override logged with admin + reason", oc?.actorId === admin.id && oc?.reason === "Integration test override");
  await setTierOverride({ actorId: admin.id, userId: R.id, level: null, reason: "Back to automatic" });
  check("override removed: back to deposits", (await tierStatus(R.id)).level === 3);
  check("tier changes never touch the ledger", (await entriesOf(R.id)) === entriesBefore);
  await expectError(
    "tier history is append-only",
    () => db.tierChange.deleteMany({ where: { userId: R.id } }),
    /append-only|not allowed|immutable|reject/i,
  );
  const G = await mkUser("override-up");
  await setTierOverride({ actorId: admin.id, userId: G.id, level: 2, reason: "VIP onboarding test" });
  check("override up congratulates", (await db.user.findUniqueOrThrow({ where: { id: G.id } })).tierEmailed === 2);

  // ---- 8. Referrer profile
  let prof = await referrerProfile(A.id);
  check("profile: name + tier only", prof?.displayName === "Ref R." && prof?.tierName === "Platinum" && prof.joinedAt === null && prof.referralCount === null, prof);
  await db.user.update({ where: { id: R.id }, data: { profileShowJoinDate: true, profileShowReferralCount: true } });
  prof = await referrerProfile(A.id);
  check("profile: real join date when shown", prof?.joinedAt === R.createdAt.toISOString());
  check("profile: real verified count when shown", prof?.referralCount === 3, prof?.referralCount);
  check("no referrer: no profile", (await referrerProfile(R.id)) === null);

  // ---- 9. Leaderboard (this month)
  const month = monthKey(new Date());
  clearLeaderCache();
  let leaders = await leadersFor(month);
  const mineRow = leaders.find((l) => l.userId === R.id);
  check("referrer ranked from real referrals", mineRow?.count === 3 && mineRow.name === "Ref R.", mineRow);
  check("ranked list is at most 10", leaders.length <= 10);
  const view = await leaderboardView();
  check("view: tier names + prizes", view.leaders.every((l) => !!l.tierName) && view.prizes[0]?.pct === 100);

  // A second referrer, then opt-out and disqualification
  const S = await mkUser("second");
  const H = await mkUser("friend-h");
  await attachReferral({ userId: H.id, code: S.referralCode!, deviceHash: device("H") });
  await approveKyc(H.id, admin.id);
  await deposit(H.id, "1");
  clearLeaderCache();
  leaders = await leadersFor(month);
  check("second referrer listed", leaders.some((l) => l.userId === S.id));
  await db.user.update({ where: { id: S.id }, data: { leaderboardOptOut: true } });
  leaders = await leadersFor(month);
  check("opted-out member hidden", !leaders.some((l) => l.userId === S.id));
  await db.user.update({ where: { id: S.id }, data: { leaderboardOptOut: false } });
  await disqualify({ actorId: admin.id, userId: S.id, month, reason: "Integration test disqualification" });
  leaders = await leadersFor(month);
  check("disqualified member removed", !leaders.some((l) => l.userId === S.id));
  await expectError(
    "disqualify needs a reason",
    () => disqualify({ actorId: admin.id, userId: R.id, month, reason: "x" }),
    /reason/,
  );

  // Month close: a far-future test month, so the real current month stays open on dev.
  const testMonth = `20${40 + Math.floor(Math.random() * 50)}-0${1 + Math.floor(Math.random() * 9)}`;
  const at = new Date(`${testMonth}-05T12:00:00Z`);
  const T = await mkUser("top");
  for (let i = 0; i < 2; i++) {
    const x = await mkUser(`tm-r${i}`);
    await db.referral.create({ data: { referrerId: R.id, refereeId: x.id, code: R.referralCode!, status: "QUALIFIED", qualifiedAt: at } });
  }
  for (let i = 0; i < 3; i++) {
    const x = await mkUser(`tm-t${i}`);
    await db.referral.create({ data: { referrerId: T.id, refereeId: x.id, code: T.referralCode!, status: "QUALIFIED", qualifiedAt: at } });
  }
  const y = await mkUser("tm-s");
  await db.referral.create({ data: { referrerId: S.id, refereeId: y.id, code: S.referralCode!, status: "QUALIFIED", qualifiedAt: at } });
  await disqualify({ actorId: admin.id, userId: S.id, month: testMonth, reason: "Integration test disqualification" });
  await expectError("can't close a month that hasn't ended", () => finalizeMonth(testMonth), /hasn't ended/);
  const later = new Date(at.getTime() + 40 * 86_400_000);
  const closed = await finalizeMonth(testMonth, later);
  check("month closed once", closed === testMonth, closed);
  check("closing again is a no-op", (await finalizeMonth(testMonth, later)) === null);
  const winners = await db.leaderboardWinner.findMany({ where: { month: testMonth }, orderBy: { rank: "asc" } });
  check(
    "winners: most referrals first, disqualified excluded",
    winners.length === 2 && winners[0].userId === T.id && winners[1].userId === R.id && winners[0].referrals === 3,
    winners.map((w) => [w.rank, w.referrals]),
  );
  const p1 = await db.feeDiscountGrant.findUnique({ where: { idempotencyKey: `leaderboard:${testMonth}:1` } });
  const p2 = await db.feeDiscountGrant.findUnique({ where: { idempotencyKey: `leaderboard:${testMonth}:2` } });
  check("#1 prize: no trading fees for 30 days", p1?.userId === T.id && p1.pct === 100 && p1.kind === "LEADERBOARD_PRIZE", p1?.description);
  check("#2 prize: 50% off", p2?.userId === R.id && p2.pct === 50);
  check(
    "prize window starts at the close, for 30 days",
    p1?.startsAt.getTime() === later.getTime() && p1.endsAt.getTime() - later.getTime() === 30 * 86_400_000,
  );
  check(
    "finalize audited as system",
    !!(await db.adminAuditLog.findFirst({ where: { action: "leaderboard.finalize", targetId: testMonth, actorId: null } })),
  );
  await expectError(
    "winners are append-only",
    () => db.leaderboardWinner.update({ where: { id: winners[0].id }, data: { rank: 99 } }),
    /append-only|not allowed|immutable|reject/i,
  );
  await expectError(
    "can't disqualify in a closed month",
    () => disqualify({ actorId: admin.id, userId: R.id, month: testMonth, reason: "Too late test" }),
    /already closed/,
  );
  check("past winners listed", (await pastWinners(200)).some((m) => m.month === testMonth));
  check("the real current month is still open", !(await db.leaderboardMonth.findUnique({ where: { month } })));

  // ---- 10. Report
  const report = await referralReport();
  const top = report.top.find((t) => t.user_id === R.id);
  check("report: sign-ups per code", top?.total === 8 && top.qualified === 5 && top.blocked === 3, top);
  check("report: funnel", report.funnel.total >= 7 && report.funnel.qualified >= 4);
}

main()
  .catch((err) => {
    console.error(err);
    check("unexpected error", false, err instanceof Error ? err.message : String(err));
  })
  .finally(async () => {
    const failed = results.filter((r) => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} passed`);
    if (failed.length) {
      console.log("FAILED:", failed.map((f) => f.name).join("; "));
      process.exitCode = 1;
    }
    await db.$disconnect();
  });
