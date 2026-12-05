// The chains the points service indexes, one entry each: the pad to read, the
// block it was deployed at, the public RPCs in order, how the quote is
// denominated, and the season running there. Kept in step with lib/config.ts
// by hand: that module pulls wagmi in, which a Node process does not want.
import { LITEFORGE_EXPLORER, LITEFORGE_RPC } from "./endpoints.ts";

export type PointsSeason = {
  number: number;
  name: string;
  /** the first block that counts (the pad's deploy block, usually) */
  start: bigint;
  /** the last block that counts; null while the season is open (a
   *  FreezeAnnounced on the pad closes it at the announced block) */
  end: bigint | null;
  /** a testnet run: worth nothing, says so on the page, wiped at the end */
  rehearsal: boolean;
};

/** A sprint: a window of blocks with a board of its own beside the season
 *  (lib/points/sprint.ts). Its days are counted in blocks, announced as
 *  block numbers: a day is `dayBlocks` blocks whatever the clock says. */
export type PointsSprint = {
  name: string;
  /** the first block that counts */
  start: bigint;
  /** blocks a day of the sprint; it ends `days` of them after the start */
  dayBlocks: bigint;
  days: number;
  /** the block whose hash decides the draw: after the end, so it does not exist while the sprint runs */
  drawBlock: bigint;
};

export type PointsChain = {
  key: string;
  chainId: number;
  name: string;
  pad: `0x${string}`;
  deployBlock: bigint;
  rpcs: string[];
  /** the nodes among `rpcs` that serve the chain's whole history (a keyed
   *  one): the only ones a trade scan asks for a long span in one request */
  archive: string[];
  /** the quote's decimals: 18 for native zkLTC, 8 for cbLTC */
  quoteDecimals: number;
  quoteSymbol: string;
  /** the chain's seconds a block as configured. The season's rules count in
   *  it (an invitee's thirty days are that many blocks, lib/points/rules.ts),
   *  so on a scored chain it stays what it was when the season opened;
   *  whatever is shown as time is measured from the chain instead. */
  blockSeconds: number;
  /** how far the chain's measured pace may be from `blockSeconds`, as a
   *  factor either way, before /api/health says so; 1.3 when absent.
   *  Infinity for a chain that makes its blocks as its traffic asks: its
   *  pace is reported and never a failure, since no figure is its pace. */
  paceTolerance?: number;
  /** blocks one eth_getLogs may cover on the first of `rpcs`; what each
   *  node takes is learned per node from its refusals */
  chunk: bigint;
  /** blocks the indexer stays behind the head, so a reorg never credits twice */
  lag: bigint;
  /** coins that don't count, lowercase */
  hidden: `0x${string}`[];
  /** the season on this chain; null for a chain indexed but not scored */
  season: PointsSeason | null;
  /** a sprint on this chain, announced, running or over; absent where none is */
  sprint?: PointsSprint | null;
  explorer: string;
};

/** Base nodes with a key, for the server alone: `BASE_RPC_URLS` in the
 *  site's environment (Netlify), comma-separated, never in the repo. The
 *  public nodes no longer serve a coin's whole history to a server (Base's
 *  rations by IP and takes 500 blocks a call, publicnode only recent blocks),
 *  so with none a scan over old blocks can stall. In the browser this is
 *  empty: the browser scans the public nodes, short spans, by itself. */
const KEYED_BASE = (process.env.BASE_RPC_URLS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter((s) => /^https:\/\//.test(s));

export const POINTS_CHAINS: Record<string, PointsChain> = {
  // LitVM's Liteforge testnet: the v11 rehearsal pad, quoted in native zkLTC
  // (a 0.05 zkLTC virtual reserve at first, so that curves graduated on faucet
  // money; 0.9375 zkLTC, 3 to graduate, for the coins created from 2026-10-10). Season 0, the rehearsal, from the pad's deploy block until LitVM
  // mainnet opens (the v9 pad's season, 56,991,201 on, was wiped with it).
  liteforge: {
    key: "liteforge",
    chainId: 4441,
    name: "LitVM Liteforge testnet",
    pad: "0x39D104b3258B6A18c5d5d967CDA182Ded20Bef7F",
    deployBlock: 57_741_789n,
    rpcs: [LITEFORGE_RPC],
    archive: [], // not tried in one request over a long span: the chain's node has not been measured for it
    quoteDecimals: 18,
    quoteSymbol: "zkLTC",
    // 0.25 s from the pad's deploy to the chain's move to new infrastructure on 2026-11-10
    // (0.25 to 0.29 over every stretch measured); since then with its traffic: 0.3 s in a
    // busy hour, 0.8 that evening, hours without a block at night. Left at 0.25: Season 0's
    // rules count in it. A day is searched by the blocks' times (lib/points/pace.ts), and
    // the pace is no alarm here: a tolerance of 3 rang the first quiet evening.
    blockSeconds: 0.25,
    paceTolerance: Infinity,
    // what the node takes in one eth_getLogs. Zeeve's, from 2026-11-12: 2,000 blocks and no
    // more ("eth_getLogs range exceeds 2000 blocks; split the range"), 0.4 s a call, the
    // pad's first blocks included. (Caldera's, until 2026-11-10, took 9,000 in two seconds
    // and the time was the call's, not the span's.) A day there is some 200,000 blocks, a
    // hundred calls: more than a Netlify function's ten seconds hold, which is why a coin's
    // history and the day of volumes come from the points service (lib/points/served.ts)
    chunk: 1_999n,
    lag: 60n,
    hidden: [],
    season: { number: 0, name: "Season 0", start: 57_741_789n, end: null, rehearsal: true },
    // The Notus Event (a sprint, lib/points/sprint.ts): seven days from block 76,476,000,
    // which the chain reaches about 2026-11-30 18:00 UTC at its usual pace (0.251 s a block
    // over the six hours before it was set, 2026-11-29 18:23 UTC), to block 78,895,199,
    // about 2026-12-07 18:30 UTC. A day is 345,600 blocks, what the season's 0.25 s makes
    // of a day and the chain makes in 24.07 hours when it does not stop: on 2026-11-28 it
    // made 295,313 blocks in a day, and the start first set for the 29th (block 76,194,000)
    // had slipped by more than four hours when it was moved. The draw is by the hash of
    // block 78,896,199, a thousand blocks after the end. Announced as block numbers: the
    // hours are estimates the page recomputes from the measured pace (POINTS.md, "The Sprint").
    sprint: { name: "Notus Event", start: 76_476_000n, dayBlocks: 345_600n, days: 7, drawBlock: 78_896_199n },
    explorer: LITEFORGE_EXPLORER,
  },
  // Base: the v12 pad in cbLTC (the v11 pad 0xEfbB…b5f4, block 52,180,589, is
  // not indexed: it was replaced, its coins left where they trade). No season here (the features
  // come with LitVM); indexed only when enabled, for a one-off genesis credit at Season 1.
  base: {
    key: "base",
    chainId: 8453,
    name: "Base",
    pad: "0x23231924281B34Bb28F10D854DB8D2DcBd7F78c5",
    deployBlock: 52_397_620n,
    // publicnode first among the public ones, as in the browser's list (lib/config.ts): from
    // 2026-12 mainnet.base.org answers 429 to eth_getLogs, drpc's free plan takes 100 blocks
    // a call and 1rpc 50, so with the keyed node out publicnode is the one that serves a scan
    rpcs: [...KEYED_BASE, "https://base-rpc.publicnode.com", "https://mainnet.base.org", "https://base.drpc.org", "https://1rpc.io/base"],
    archive: KEYED_BASE,
    quoteDecimals: 8,
    quoteSymbol: "cbLTC",
    blockSeconds: 0.2, // 2 s until block 53,556,119 (2026-11-05), 0.2 s since; measured again by /api/health
    // a keyed node takes 10,000 blocks a call; the public ones name their own cap, learned per node
    chunk: KEYED_BASE.length ? 9_999n : 1_999n,
    lag: 60n,
    hidden: ["0xf679e4b6058e2c8678bcdee9e17292907250132e"], // the owner's first Notus, not taken (lib/config.ts HIDDEN_TOKENS)
    season: null,
    explorer: "https://base.blockscout.com",
  },
};

/** the chain that scores points for a wagmi chain id, if any */
export function pointsChainById(chainId: number): PointsChain | null {
  for (const c of Object.values(POINTS_CHAINS)) if (c.chainId === chainId && c.season) return c;
  return null;
}
