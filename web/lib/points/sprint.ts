// The Sprint: a one-week event on a chain with its own board, beside the
// season and without touching it. Everyone starts from zero at the start
// block; only what happens up to the end block counts. Pure arithmetic over
// the same facts the season reads (the pad's trades, the coins and their
// graduations) plus the swaps in a graduated coin's pool, so it replays the
// same on every run. POINTS.md, "The Sprint", says why each rule is there.
//
// The rules, as announced:
//   - 20 points per quote unit traded, buy or sell, on a coin's curve or in
//     its pool, on the first 3 units a wallet trades each day: 60 points a
//     day at most, 420 over the week;
//   - among the first 25 buyers of a coin: twice the points on that coin,
//     inside the same 60 a day (the day's 60 come with 1.5 units, not 3);
//   - a coin created by the wallet that graduates in the window: 100 points,
//     once per wallet;
//   - trades on a coin the wallet created, or whose fees it receives, do not
//     count; referrals do not exist here;
//   - the ranking is by points; ties go to the wallet with more days of 3
//     units traded, then more different coins traded, then the one that got
//     there first;
//   - a ticket for the draw: 5 units of counted volume, activity on 4 of the
//     7 days, 3 different coins.

import { encodePacked, keccak256 } from "viem";
import type { PointsSprint } from "./chains.ts";
import type { Coin, Side } from "./rules.ts";

export const SPRINT_RULES = {
  /** points, in thousandths, per whole quote unit traded */
  milliPerQuote: 20_000n,
  /** whole quote units a wallet's day counts */
  dailyQuote: 3n,
  /** points, in thousandths, a wallet's day gives at most */
  dailyMilli: 60_000n,
  /** the first distinct buyers of a coin, its creator aside, earn double on it */
  earlyBuyers: 25,
  earlyMultiplier: 2n,
  /** the creator of a coin that graduates in the window, once per wallet */
  graduationMilli: 100_000n,
  /** a ticket for the draw: counted volume in whole quote units, days with a counted trade, coins traded */
  ticketQuote: 5n,
  ticketDays: 4,
  ticketCoins: 3,
  /** the prizes, in dollars: the first five of the board, then as many drawn */
  top: [100, 60, 40, 30, 20],
  drawn: 5,
  drawnPrize: 50,
} as const;

/** a trade as the Sprint reads it: the pad's curve trades and the pools' swaps alike */
export type SprintTrade = {
  tx: `0x${string}`;
  logIndex: number;
  block: bigint;
  token: `0x${string}`;
  wallet: `0x${string}`;
  side: Side;
  /** the quote moved, in its smallest unit */
  quote: bigint;
};

export type SprintRow = {
  wallet: `0x${string}`;
  /** points, in thousandths */
  milli: bigint;
  /** the quote that counted (inside each day's cap), in its smallest unit */
  volume: bigint;
  /** days whose cap of volume the wallet filled */
  fullDays: number;
  /** days with a trade that counted */
  activeDays: number;
  /** different coins with a trade that counted */
  coins: number;
  /** where the wallet's last point was earned: the earlier, the better in a tie */
  reachedBlock: bigint;
  reachedIndex: number;
  /** whether the wallet holds a ticket for the draw */
  ticket: boolean;
  /** the day in progress (the last the wallet traded in), for "what is left today" */
  lastDay: number;
  lastDayVolume: bigint;
  lastDayMilli: bigint;
};

export const sprintEnd = (s: PointsSprint): bigint => s.start + s.dayBlocks * BigInt(s.days) - 1n;

/** the day of the sprint a block falls in, from 0; null outside the window */
export function sprintDay(s: PointsSprint, block: bigint): number | null {
  if (block < s.start || block > sprintEnd(s)) return null;
  return Number((block - s.start) / s.dayBlocks);
}

const low = (a: string) => a.toLowerCase() as `0x${string}`;
const byOrder = (a: { block: bigint; logIndex: number }, b: { block: bigint; logIndex: number }) =>
  a.block === b.block ? a.logIndex - b.logIndex : a.block < b.block ? -1 : 1;

export type SprintInput = {
  /** every trade known, the ones before the window included: who a coin's first buyers were is read from all of them */
  trades: SprintTrade[];
  coins: Iterable<Coin>;
  /** who receives a coin's creator fees where the creator named somebody else (token → wallet, lowercase) */
  feeRecipients?: Map<string, string>;
  sprint: PointsSprint;
  quoteDecimals: number;
  /** coins that don't count, lowercase */
  hidden: Set<string>;
};

/** The Sprint's board, best first. */
export function computeSprint(input: SprintInput): SprintRow[] {
  const { sprint, hidden } = input;
  const unit = 10n ** BigInt(input.quoteDecimals);
  const capQuote = SPRINT_RULES.dailyQuote * unit;
  const coins = new Map<string, Coin>();
  for (const c of input.coins) coins.set(low(c.token), c);
  const owns = (wallet: string, token: string) => {
    const c = coins.get(token);
    return (c !== undefined && low(c.creator) === wallet) || input.feeRecipients?.get(token) === wallet;
  };
  const trades = input.trades.filter((t) => !hidden.has(low(t.token))).sort(byOrder);

  // a coin's first buyers, its creator aside, over its whole life
  const early = new Map<string, Set<string>>();
  for (const t of trades) {
    if (t.side !== "buy") continue;
    const token = low(t.token);
    const wallet = low(t.wallet);
    const c = coins.get(token);
    if (c && low(c.creator) === wallet) continue;
    let set = early.get(token);
    if (!set) early.set(token, (set = new Set()));
    if (set.size < SPRINT_RULES.earlyBuyers) set.add(wallet);
  }

  type State = SprintRow & { days: Map<number, { volume: bigint; milli: bigint }>; coinSet: Set<string>; graduated: boolean };
  const rows = new Map<string, State>();
  const rowOf = (wallet: `0x${string}`): State => {
    let r = rows.get(wallet);
    if (!r) {
      r = {
        wallet,
        milli: 0n,
        volume: 0n,
        fullDays: 0,
        activeDays: 0,
        coins: 0,
        reachedBlock: 0n,
        reachedIndex: 0,
        ticket: false,
        lastDay: 0,
        lastDayVolume: 0n,
        lastDayMilli: 0n,
        days: new Map(),
        coinSet: new Set(),
        graduated: false,
      };
      rows.set(wallet, r);
    }
    return r;
  };

  // what happened in the window, in the chain's order: trades and graduations together, so
  // "who got there first" reads the same whatever earned the last point
  type Step = { block: bigint; logIndex: number; trade?: SprintTrade; coin?: Coin };
  const steps: Step[] = [];
  for (const t of trades) if (sprintDay(sprint, t.block) !== null) steps.push({ block: t.block, logIndex: t.logIndex, trade: t });
  for (const c of coins.values()) {
    if (c.graduatedBlock === null || sprintDay(sprint, c.graduatedBlock) === null || hidden.has(low(c.token))) continue;
    // a graduation is the last thing its block's trade does: after every trade of that block
    steps.push({ block: c.graduatedBlock, logIndex: Number.MAX_SAFE_INTEGER, coin: c });
  }
  steps.sort(byOrder);

  for (const s of steps) {
    if (s.coin) {
      const r = rowOf(low(s.coin.creator));
      if (r.graduated) continue; // once per wallet
      r.graduated = true;
      r.milli += SPRINT_RULES.graduationMilli;
      r.reachedBlock = s.block;
      r.reachedIndex = s.logIndex;
      continue;
    }
    const t = s.trade!;
    const token = low(t.token);
    const wallet = low(t.wallet);
    if (owns(wallet, token)) continue; // points come from other people's coins
    const day = sprintDay(sprint, t.block)!;
    const r = rowOf(wallet);
    let d = r.days.get(day);
    if (!d) r.days.set(day, (d = { volume: 0n, milli: 0n }));
    const left = capQuote - d.volume;
    const counted = t.quote < left ? t.quote : left;
    if (counted <= 0n) continue;
    const base = (counted * SPRINT_RULES.milliPerQuote) / unit;
    const wanted = early.get(token)?.has(wallet) ? base * SPRINT_RULES.earlyMultiplier : base;
    const room = SPRINT_RULES.dailyMilli - d.milli;
    const milli = wanted < room ? wanted : room;
    d.volume += counted;
    d.milli += milli;
    r.volume += counted;
    r.coinSet.add(token);
    if (milli > 0n) {
      r.milli += milli;
      r.reachedBlock = t.block;
      r.reachedIndex = t.logIndex;
    }
  }

  const out: SprintRow[] = [];
  for (const r of rows.values()) {
    if (r.milli === 0n && r.volume === 0n) continue;
    let last = 0;
    for (const [day, d] of r.days) {
      if (d.volume > 0n) r.activeDays++;
      if (d.volume >= capQuote) r.fullDays++;
      if (day >= last) last = day;
    }
    const ld = r.days.get(last);
    out.push({
      wallet: r.wallet,
      milli: r.milli,
      volume: r.volume,
      fullDays: r.fullDays,
      activeDays: r.activeDays,
      coins: r.coinSet.size,
      reachedBlock: r.reachedBlock,
      reachedIndex: r.reachedIndex,
      ticket: r.volume >= SPRINT_RULES.ticketQuote * unit && r.activeDays >= SPRINT_RULES.ticketDays && r.coinSet.size >= SPRINT_RULES.ticketCoins,
      lastDay: last,
      lastDayVolume: ld?.volume ?? 0n,
      lastDayMilli: ld?.milli ?? 0n,
    });
  }
  return out.sort(
    (a, b) =>
      (a.milli === b.milli ? 0 : a.milli > b.milli ? -1 : 1) ||
      b.fullDays - a.fullDays ||
      b.coins - a.coins ||
      byOrder({ block: a.reachedBlock, logIndex: a.reachedIndex }, { block: b.reachedBlock, logIndex: b.reachedIndex }) ||
      (a.wallet < b.wallet ? -1 : 1)
  );
}

/** The draw: `n` wallets out of `eligible`, decided by a block's hash and by nothing else, so
 *  anyone redoes it. The wallets are put in the order of their addresses; for each prize the
 *  hash of (seed, the prize's number) names one of those still in, which then leaves. */
export function drawWinners(eligible: string[], seed: `0x${string}`, n: number): `0x${string}`[] {
  const pool = [...new Set(eligible.map(low))].sort();
  const winners: `0x${string}`[] = [];
  for (let i = 0; i < n && pool.length > 0; i++) {
    const h = keccak256(encodePacked(["bytes32", "uint256"], [seed, BigInt(i)]));
    const at = Number(BigInt(h) % BigInt(pool.length));
    winners.push(pool.splice(at, 1)[0]);
  }
  return winners;
}

/** Who wins what, from the final board and the draw block's hash: the first five of the
 *  board, then five drawn among the ticket holders who are not among them. */
export function sprintWinners<T extends { wallet: `0x${string}`; milli: bigint; ticket: boolean }>(
  rows: T[],
  seed: `0x${string}`
): { top: T[]; drawn: `0x${string}`[]; eligible: number } {
  const top = rows.filter((r) => r.milli > 0n).slice(0, SPRINT_RULES.top.length);
  const taken = new Set(top.map((r) => r.wallet));
  const eligible = rows.filter((r) => r.ticket && !taken.has(r.wallet)).map((r) => r.wallet);
  return { top, drawn: drawWinners(eligible, seed, SPRINT_RULES.drawn), eligible: eligible.length };
}
