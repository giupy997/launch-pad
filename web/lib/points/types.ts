// What the points service answers, as the site reads it. Pure types: shared
// by the service (web/lib/points/indexer.ts) and the browser (client.ts).

import type { LedgerKind } from "./rules.ts";
import type { PackedTrade } from "../trades/scan.ts";

export type SeasonView = {
  chain: string;
  chainId: number;
  name: string;
  season: { number: number; name: string; start: string; end: string | null; rehearsal: boolean } | null;
  quoteSymbol: string;
  rules: {
    version: number;
    pointsPerQuote: number;
    holderBonusPct: number;
    creatorGraduation: number;
    earlyBuyers: number;
    earlyBuyer: number;
    inviterPct: number;
    inviteePct: number;
    inviteeDays: number;
  };
  indexed: {
    last: string;
    head: string;
    lagBlocks: number;
    trades: number;
    coins: number;
    graduations: number;
    wallets: number;
    referrals: number;
    /** the newest block whose coin transfers are counted: behind `last` while they are backfilled */
    transfersLast: string;
  };
  updatedAt: number | null;
  lastError: string | null;
};

export type LeaderboardRow = {
  rank: number;
  wallet: `0x${string}`;
  points: number;
  trades: number;
  /** quote moved, in its smallest unit, as a decimal string */
  volume: string;
  invitees: number;
};

export type LeaderboardResponse = {
  season: SeasonView["season"];
  updatedAt: number | null;
  rows: LeaderboardRow[];
};

/** one coin's trades on the pad's curve, as the site's feed packs them
 *  (lib/trades/scan.ts): oldest first, the block's time where the service
 *  has read it, 0 otherwise. Pool swaps after a graduation are not the pad's
 *  events: the site reads them from the chain, from `last` on. */
export type CoinTradesView = {
  chain: string;
  chainId: number;
  token: `0x${string}`;
  /** the newest block whose events are in the answer */
  last: string;
  /** the block the coin was created at; null for a coin the service does not know */
  created: string | null;
  /** the block it graduated at; null while on its curve */
  graduated: string | null;
  trades: PackedTrade[];
  updatedAt: number | null;
};

/** the pad's curve trades from block `from` on, every coin together, as the
 *  site's feed packs them: what the explore cards' day of volumes is made of
 *  on a chain whose public node cannot scan a day of logs in time
 *  (Liteforge). Pool swaps after a graduation are not the pad's events: the
 *  site reads them from the chain, from `last` on. `token` is "all". */
export type PadTradesView = {
  chain: string;
  chainId: number;
  token: "all";
  from: string;
  last: string;
  trades: PackedTrade[];
  updatedAt: number | null;
};

/** who holds one coin, from every Transfer of it the service has read: the
 *  wallets with a balance, the largest first, contracts among the largest
 *  (the pad, the pool) named and not counted. `partial` while the coins'
 *  transfers are still being read up to the pad's own block. */
export type CoinHoldersView = {
  chain: string;
  chainId: number;
  token: `0x${string}`;
  /** the newest block whose transfers are counted */
  last: string;
  created: string | null;
  graduated: string | null;
  /** the coin's birth, unix seconds; null while unknown */
  launched: number | null;
  holders: number;
  partial: boolean;
  /** address, balance in wei as a decimal string, whether it is a contract */
  top: { a: string; b: string; c: boolean }[];
  updatedAt: number | null;
};

export type WalletView = {
  wallet: `0x${string}`;
  rank: number | null;
  points: number;
  byKind: { kind: LedgerKind; label: string; points: number }[];
  trades: number;
  /** quote moved, in its smallest unit, as a decimal string */
  volume: string;
  inviter: `0x${string}` | null;
  invitees: { wallet: `0x${string}`; points: number }[];
  /** the block the invitee's own bonus lasts to, if bound */
  inviteeBonusUntil: string | null;
};

/** a wallet's line on the sprint's board (lib/points/sprint.ts) */
export type SprintRowView = {
  rank: number;
  wallet: `0x${string}`;
  points: number;
  /** the quote that counted, inside each day's cap, in its smallest unit, as a decimal string */
  volume: string;
  /** days whose cap the wallet filled, days with a counted trade, different coins traded */
  fullDays: number;
  activeDays: number;
  coins: number;
  /** whether the wallet holds a ticket for the draw */
  ticket: boolean;
};

export type SprintView = {
  chain: string;
  name: string;
  /** the window, in blocks: the first and the last that count, a day's blocks, the days */
  start: string;
  end: string;
  dayBlocks: string;
  days: number;
  /** the block whose hash decides the draw */
  drawBlock: string;
  state: "upcoming" | "running" | "ended";
  /** the day in progress, from 1; null outside the window */
  day: number | null;
  /** true once every block of the window is read: the board is the final one */
  final: boolean;
  /** the pad's block and the pools' block the board is computed up to */
  last: string;
  swapsLast: string;
  quoteSymbol: string;
  /** the chain's usual seconds a block (the median of its last stretches of some three hours): for an estimate of when a block comes */
  blockSeconds: number;
  rules: {
    pointsPerQuote: number;
    dailyQuote: number;
    dailyPoints: number;
    earlyBuyers: number;
    graduation: number;
    ticketQuote: number;
    ticketDays: number;
    ticketCoins: number;
    top: number[];
    drawn: number;
    drawnPrize: number;
  };
  wallets: number;
  tickets: number;
  /** graduated coins whose pool is read */
  pools: number;
  rows: SprintRowView[];
  /** a day's cap in the quote's smallest unit, as a decimal string */
  capQuote: string;
  updatedAt: number | null;
  swapsError: string | null;
};

export type SprintWalletView = {
  wallet: `0x${string}`;
  row: SprintRowView | null;
  /** the day in progress and what the wallet has of it; null outside the window */
  today: { day: number; volume: string; points: number } | null;
};
