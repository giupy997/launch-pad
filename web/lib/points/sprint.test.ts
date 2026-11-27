// The Sprint's rules against made-up facts: the daily cap, the first buyers'
// double, a wallet's own coins, the graduation bonus, the window, the ties,
// the tickets and the draw.
//   node --test --experimental-strip-types web/lib/points/sprint.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { PointsSprint } from "./chains.ts";
import type { Coin } from "./rules.ts";
import { computeSprint, drawWinners, sprintDay, sprintEnd, sprintWinners, type SprintRow, type SprintTrade } from "./sprint.ts";

const LTC = 10n ** 18n;
const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as `0x${string}`;
const A = addr(0xa1), B = addr(0xb2), C = addr(0xc3), D = addr(0xd4), CREATOR = addr(0xcc);
const COIN1 = addr(0x1001), COIN2 = addr(0x1002), COIN3 = addr(0x1003), OWN = addr(0x1004);
// a week of ten-block days from block 1,000: the window is 1,000 to 1,069
const sprint: PointsSprint = { name: "Sprint", start: 1_000n, dayBlocks: 10n, days: 7, drawBlock: 1_100n };
const day = (d: number, offset = 0) => 1_000n + BigInt(d) * 10n + BigInt(offset);
const coins: Coin[] = [COIN1, COIN2, COIN3].map((token) => ({ token, creator: CREATOR, createdBlock: 900n, graduatedBlock: null }));
let n = 0;
const trade = (wallet: `0x${string}`, ltc: number, block: bigint, token = COIN1, side: SprintTrade["side"] = "buy"): SprintTrade => ({
  tx: `0x${(++n).toString(16).padStart(64, "0")}`,
  logIndex: n,
  block,
  token,
  wallet,
  side,
  quote: BigInt(Math.round(ltc * 1e6)) * (LTC / 10n ** 6n),
});
/** twenty-five strangers buy the coin first, so nobody in a test is an early buyer by accident */
const crowd = (token: `0x${string}`, block = 950n) => Array.from({ length: 25 }, (_, i) => trade(addr(0x9000 + i), 0.001, block, token));
const run = (trades: SprintTrade[], extra: Partial<Parameters<typeof computeSprint>[0]> = {}) =>
  computeSprint({ trades, coins, sprint, quoteDecimals: 18, hidden: new Set(), ...extra });
const of = (rows: SprintRow[], w: string) => rows.find((r) => r.wallet === w);

test("the window: a day is a count of blocks, the end is the last block of the seventh", () => {
  assert.equal(sprintEnd(sprint), 1_069n);
  assert.equal(sprintDay(sprint, 999n), null);
  assert.equal(sprintDay(sprint, 1_000n), 0);
  assert.equal(sprintDay(sprint, 1_009n), 0);
  assert.equal(sprintDay(sprint, 1_010n), 1);
  assert.equal(sprintDay(sprint, 1_069n), 6);
  assert.equal(sprintDay(sprint, 1_070n), null);
});

test("20 points per unit on the first 3 units of a day; the next day counts afresh", () => {
  const rows = run([...crowd(COIN1), trade(A, 2, day(0)), trade(A, 2, day(0, 1), COIN1, "sell"), trade(A, 5, day(0, 2)), trade(A, 1, day(1))]);
  const a = of(rows, A)!;
  assert.equal(a.milli, 80_000n); // 60 on the first day (2 + 1 of the second trade), 20 on the second
  assert.equal(a.volume, 4n * LTC);
  assert.equal(a.fullDays, 1);
  assert.equal(a.activeDays, 2);
});

test("a first buyer earns double on that coin, inside the same 60 a day", () => {
  // A is the coin's first buyer (before the window: the first buyers are the coin's, of any day)
  const rows = run([trade(A, 0.001, 940n), trade(A, 1.5, day(0)), trade(A, 1, day(0, 1)), trade(B, 1.5, day(0, 2)), ...crowd(COIN2), trade(A, 1, day(1), COIN2)]);
  const a = of(rows, A)!;
  // day 0: 1.5 units at double are the day's 60; the next unit counts as volume and earns nothing more.
  // day 1: on another coin, where A is no first buyer: 20
  assert.equal(a.milli, 80_000n);
  assert.equal(a.volume, 35n * (LTC / 10n)); // 2.5 on day 0, 1 on day 1
  // B bought second: a first buyer too, 1.5 units at double
  assert.equal(of(rows, B)!.milli, 60_000n);
});

test("a wallet's own coin, or one whose fees it receives, earns it nothing", () => {
  const own: Coin = { token: OWN, creator: A, createdBlock: 900n, graduatedBlock: null };
  const trades = [...crowd(COIN1), trade(A, 2, day(0), OWN), trade(A, 1, day(0, 1)), trade(B, 1, day(0, 2), OWN), trade(C, 2, day(0, 3))];
  const rows = computeSprint({ trades, coins: [...coins, own], sprint, quoteDecimals: 18, hidden: new Set(), feeRecipients: new Map([[COIN1, C]]) });
  assert.equal(of(rows, A)!.milli, 20_000n); // the unit on somebody else's coin
  assert.equal(of(rows, A)!.coins, 1);
  assert.equal(of(rows, B)!.milli, 40_000n); // B is among OWN's first buyers: double on one unit
  assert.equal(of(rows, C), undefined); // COIN1's fees go to C: nothing
});

test("a coin that graduates in the window gives its creator 100, once per wallet", () => {
  const g1: Coin = { token: addr(0x2001), creator: D, createdBlock: day(0), graduatedBlock: day(2) };
  const g2: Coin = { token: addr(0x2002), creator: D, createdBlock: day(1), graduatedBlock: day(3) };
  const before: Coin = { token: addr(0x2003), creator: B, createdBlock: 800n, graduatedBlock: 990n };
  const after: Coin = { token: addr(0x2004), creator: C, createdBlock: day(6), graduatedBlock: 1_070n };
  const rows = computeSprint({ trades: [], coins: [g1, g2, before, after], sprint, quoteDecimals: 18, hidden: new Set() });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].wallet, D);
  assert.equal(rows[0].milli, 100_000n);
  assert.equal(rows[0].reachedBlock, day(2), "the first graduation is the one that counts");
});

test("only the window counts: a trade before the start or after the end is no volume", () => {
  const rows = run([...crowd(COIN1), trade(A, 3, 999n), trade(A, 1, 1_000n), trade(A, 3, 1_070n)]);
  assert.equal(of(rows, A)!.milli, 20_000n);
  assert.equal(of(rows, A)!.volume, LTC);
});

test("a hidden coin does not count", () => {
  const rows = run([...crowd(COIN1), trade(A, 1, day(0)), trade(A, 1, day(0, 1), COIN2)], { hidden: new Set([COIN2]) });
  assert.equal(of(rows, A)!.milli, 20_000n);
});

test("ties: more days of 3 units, then more coins, then who got there first", () => {
  const base = [...crowd(COIN1), ...crowd(COIN2), ...crowd(COIN3)];
  // 60 points each. A: one full day. B: 1.5 units on each of two days (no full day).
  const rows = run([...base, trade(B, 1.5, day(0)), trade(B, 1.5, day(1)), trade(A, 3, day(2))]);
  assert.deepEqual(rows.filter((r) => r.wallet === A || r.wallet === B).map((r) => r.wallet), [A, B]);
  // equal full days: two coins beat one
  const rows2 = run([...base, trade(A, 3, day(0)), trade(B, 1.5, day(1)), trade(B, 1.5, day(1, 1), COIN2)]);
  assert.deepEqual(rows2.filter((r) => r.wallet === A || r.wallet === B).map((r) => r.wallet), [B, A]);
  // equal in both: the earlier last point wins
  const rows3 = run([...base, trade(B, 3, day(1)), trade(A, 3, day(0))]);
  assert.deepEqual(rows3.filter((r) => r.wallet === A || r.wallet === B).map((r) => r.wallet), [A, B]);
});

test("a ticket takes 5 units of counted volume, 4 days and 3 coins", () => {
  const base = [...crowd(COIN1), ...crowd(COIN2), ...crowd(COIN3)];
  const four = (w: `0x${string}`, tokens: `0x${string}`[]) => [0, 1, 2, 3].map((d) => trade(w, 1.5, day(d), tokens[d % tokens.length]));
  const rows = run([
    ...base,
    ...four(A, [COIN1, COIN2, COIN3]), // 6 units, 4 days, 3 coins
    ...four(B, [COIN1, COIN2]), // two coins only
    ...[0, 1, 2].map((d) => trade(C, 3, day(d), [COIN1, COIN2, COIN3][d])), // three days only
    ...four(D, [COIN1, COIN2, COIN3]).map((t) => ({ ...t, quote: LTC })), // 4 units only
  ]);
  assert.equal(of(rows, A)!.ticket, true);
  assert.equal(of(rows, B)!.ticket, false);
  assert.equal(of(rows, C)!.ticket, false);
  assert.equal(of(rows, D)!.ticket, false);
});

test("the draw: the same seed gives the same wallets, each once; another seed, others", () => {
  const eligible = Array.from({ length: 40 }, (_, i) => addr(0x5000 + i));
  const seed = `0x${"ab".repeat(32)}` as const;
  const w = drawWinners(eligible, seed, 5);
  assert.equal(w.length, 5);
  assert.equal(new Set(w).size, 5);
  assert.deepEqual(drawWinners([...eligible].reverse(), seed, 5), w, "the order the wallets come in does not matter");
  assert.notDeepEqual(drawWinners(eligible, `0x${"cd".repeat(32)}`, 5), w);
  assert.deepEqual(drawWinners(eligible.slice(0, 3), seed, 5).length, 3, "fewer tickets than prizes: everyone with a ticket");
});

test("the winners: the first five of the board, then five drawn among the other ticket holders", () => {
  const row = (i: number, milli: bigint, ticket: boolean): SprintRow => ({
    wallet: addr(0x6000 + i), milli, volume: 0n, fullDays: 0, activeDays: 0, coins: 0, reachedBlock: 0n, reachedIndex: 0, ticket, lastDay: 0, lastDayVolume: 0n, lastDayMilli: 0n,
  });
  const rows = Array.from({ length: 30 }, (_, i) => row(i, BigInt(1_000 - i), i % 2 === 0));
  const res = sprintWinners(rows, `0x${"11".repeat(32)}`);
  assert.deepEqual(res.top.map((r) => r.wallet), rows.slice(0, 5).map((r) => r.wallet));
  assert.equal(res.eligible, 12); // the fifteen even rows less the three among the first five
  assert.equal(res.drawn.length, 5);
  for (const d of res.drawn) {
    assert.ok(!res.top.some((r) => r.wallet === d), "a top wallet is not drawn too");
    assert.ok(rows.find((r) => r.wallet === d)!.ticket);
  }
});
