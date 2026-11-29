// One chain's points, live: reads the pad's logs a stretch at a time, keeps
// the facts (trades, coins, bindings) in memory and on disk, and recomputes
// the ledger from them after every pass. Serves the leaderboard and a
// wallet's view from memory.

import { type PointsChain } from "./chains.ts";
import { addressOf, callData, decodePadLog, decodePoolSwaps, decodeTransferLog, eventOrder, PAD_TOPICS, SWAP_TOPIC, TRANSFER_TOPIC, type PadEvent, type PoolRef } from "./decode.ts";
import { blocksSince, usualPace } from "./pace.ts";

/** a node's host, the name a learned chunk is kept under (never its path: a URL may carry a key) */
export function nodeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}
import { verifyReferral } from "./referral.ts";
import {
  computeLedger,
  inviteeBonusBlocks,
  KIND_LABELS,
  milliToPoints,
  ranking,
  RULES,
  RULES_VERSION,
  totals,
  type Coin,
  type LedgerEntry,
  type LedgerKind,
  type Referral,
  type Trade,
  inviterChainHas,
} from "./rules.ts";
import { stretches, type Nodes } from "./scan.ts";
import { computeSprint, sprintDay, sprintEnd, SPRINT_RULES, type SprintRow, type SprintTrade } from "./sprint.ts";
import type { Store } from "./store.ts";
import type { CoinHoldersView, CoinTradesView, LeaderboardRow, PadTradesView, SeasonView, SprintRowView, SprintView, SprintWalletView, WalletView } from "./types.ts";
import type { PackedTrade } from "../trades/scan.ts";

const ZERO = "0x0000000000000000000000000000000000000000";
const DEAD = "0x000000000000000000000000000000000000dead";
/** holders an answer names, largest first */
const TOP = 100;
/** the largest balances checked for code (where the pad, the pool and the migrator sit) */
const PROBE = 8;
/** block times read from the chain per answer: the rest come with the next */
const STAMPS_PER_CALL = 60;
/** graduated coins whose pool is asked of the chain in one pass (three reads each) */
const POOLS_PER_PASS = 25;
/** passes before a graduated coin found without a pool is asked about again */
const NO_POOL_PASSES = 200;
/** how long a coin's fee recipient is believed, and how many are read a pass */
const FEE_RECIPIENT_MS = 10 * 60_000;
const FEE_READS_PER_PASS = 20;
const low = (a: string) => a.toLowerCase() as `0x${string}`;

export type IndexerOptions = {
  /** ranges per pass, so a backfill proceeds in passes while the API answers */
  maxChunksPerPass?: number;
  now?: () => number;
};

export class ChainIndexer {
  readonly chain: PointsChain;
  readonly nodes: Nodes;
  readonly store: Store;
  readonly trades: Trade[] = [];
  readonly coins = new Map<string, Coin>();
  readonly referrals = new Map<string, Referral>();
  /** every coin's balances by wallet, the sum of its transfers (the pad's own and the pool's among them) */
  readonly balances = new Map<`0x${string}`, Map<`0x${string}`, bigint>>();
  /** the newest block fully indexed */
  last: bigint;
  /** the newest block whose coin transfers are indexed: behind `last` while they are backfilled
   *  (a service that never read them starts at the deploy block, a stretch a pass) */
  transfersLast: bigint;
  transfersError: string | null = null;
  /** The Sprint's swaps: the trades in the pools of graduated coins, read over the sprint's
   *  window alone (the season scores the pad's curve; nothing reads the pools outside it). */
  readonly swaps: SprintTrade[] = [];
  /** the pool of each graduated coin, by the coin, as the chain named it */
  readonly pools = new Map<string, PoolRef>();
  /** graduated coins the chain named no pool for, and the pass that asked */
  private readonly noPool = new Map<string, number>();
  /** the newest block whose pool swaps are indexed */
  swapsLast: bigint;
  swapsError: string | null = null;
  /** who receives a coin's creator fees where it is not the creator, for the coins traded in
   *  the sprint: their trades on it do not count (read from the pad, believed ten minutes) */
  private readonly feeRecipients = new Map<string, string>();
  private readonly feeReadAt = new Map<string, number>();
  sprintRows: SprintRow[] = [];
  private sprintRanks = new Map<string, number>();
  private readonly blockTimes = new Map<bigint, number>();
  private readonly isContract = new Map<string, boolean>();
  head = 0n;
  /** a FreezeAnnounced on the pad: the season ends there */
  freezeBlock: bigint | null = null;
  ledger: LedgerEntry[] = [];
  totals = new Map<`0x${string}`, bigint>();
  ranks = new Map<`0x${string}`, number>();
  board: { wallet: `0x${string}`; milli: bigint }[] = [];
  lastError: string | null = null;
  updatedAt: number | null = null;
  passes = 0;
  private readonly maxChunksPerPass: number;
  private readonly now: () => number;
  private readonly hidden: Set<string>;
  /** every event applied, by transaction and log index: an event is counted once however
   *  often it is read (a crash between the events and the checkpoint has the next start
   *  read the same logs again; a log file written twice holds them twice) */
  private readonly seen = new Set<string>();

  constructor(chain: PointsChain, nodes: Nodes, store: Store, opts: IndexerOptions = {}) {
    this.chain = chain;
    this.nodes = nodes;
    this.store = store;
    this.maxChunksPerPass = opts.maxChunksPerPass ?? 40;
    this.now = opts.now ?? Date.now;
    this.hidden = new Set(chain.hidden.map((a) => a.toLowerCase()));
    const meta = store.readMeta();
    for (const ev of store.loadEvents()) this.apply(ev);
    for (const r of store.loadReferrals()) this.referrals.set(r.invitee.toLowerCase(), r);
    this.last = meta?.last ?? chain.deployBlock - 1n;
    this.transfersLast = meta?.transfersLast ?? chain.deployBlock - 1n;
    for (const pool of store.loadPools()) this.pools.set(pool.token, pool);
    // a service that never read the pools starts at the sprint's first block, or where the
    // pad's logs stand if that is earlier: nothing before the window is ever read
    this.swapsLast = meta?.swapsLast ?? (chain.sprint && chain.sprint.start - 1n < this.last ? chain.sprint.start - 1n : this.last);
    this.recompute();
  }

  private meta() {
    return {
      last: this.last,
      rulesVersion: RULES_VERSION,
      chunk: this.nodes.chunk,
      chunkFrom: nodeHost(this.nodes.urls[0]),
      transfersLast: this.transfersLast,
      swapsLast: this.swapsLast,
    };
  }

  private apply(ev: PadEvent) {
    const key = `${ev.tx}:${ev.logIndex}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    switch (ev.kind) {
      case "created":
        this.coins.set(ev.token, { token: ev.token, creator: ev.creator, createdBlock: ev.block, graduatedBlock: null });
        break;
      case "bought":
      case "sold":
        this.trades.push({
          tx: ev.tx,
          logIndex: ev.logIndex,
          block: ev.block,
          token: ev.token,
          wallet: ev.wallet,
          side: ev.kind === "bought" ? "buy" : "sell",
          quote: ev.quote,
          tokens: ev.tokens,
        });
        break;
      case "graduated": {
        const c = this.coins.get(ev.token);
        if (c) c.graduatedBlock = ev.block;
        else this.coins.set(ev.token, { token: ev.token, creator: "0x0000000000000000000000000000000000000000", createdBlock: ev.block, graduatedBlock: ev.block });
        break;
      }
      case "freeze":
        this.freezeBlock = ev.freezeBlock;
        break;
      case "freezeCancelled":
        this.freezeBlock = null; // withdrawn before it landed: the season runs on
        break;
      case "swap":
        this.swaps.push({ tx: ev.tx, logIndex: ev.logIndex, block: ev.block, token: ev.token, wallet: ev.wallet, side: ev.side, quote: ev.quote });
        break;
      case "transfer": {
        let b = this.balances.get(ev.token);
        if (!b) {
          b = new Map();
          this.balances.set(ev.token, b);
        }
        if (ev.from !== ZERO) b.set(ev.from, (b.get(ev.from) ?? 0n) - ev.value); // a mint comes from nowhere
        if (ev.to !== ZERO) b.set(ev.to, (b.get(ev.to) ?? 0n) + ev.value); // a burn goes nowhere
        break;
      }
    }
  }

  /** the season as it stands: configured, closed early by a freeze */
  effectiveSeason() {
    const s = this.chain.season;
    if (!s) return null;
    const end = s.end ?? this.freezeBlock;
    return { ...s, end };
  }

  /** trades and volume per wallet in the season, computed once per recompute (the board read it per row) */
  private stats = new Map<string, { trades: number; volume: bigint }>();

  recompute() {
    const season = this.effectiveSeason();
    this.ledger = season
      ? computeLedger({
          trades: this.trades,
          coins: this.coins.values(),
          referrals: this.referrals.values(),
          season,
          quoteDecimals: this.chain.quoteDecimals,
          blockSeconds: this.chain.blockSeconds,
          hidden: this.hidden,
        })
      : [];
    this.totals = totals(this.ledger);
    this.board = ranking(this.totals);
    this.ranks = new Map(this.board.map((r, i) => [r.wallet, i + 1]));
    const stats = new Map<string, { trades: number; volume: bigint }>();
    for (const t of this.trades) {
      if (season && (t.block < season.start || (season.end !== null && t.block > season.end))) continue;
      if (this.hidden.has(t.token)) continue;
      const s = stats.get(t.wallet) ?? { trades: 0, volume: 0n };
      s.trades++;
      s.volume += t.quote;
      stats.set(t.wallet, s);
    }
    this.stats = stats;
    const sprint = this.chain.sprint;
    if (sprint) {
      this.sprintRows = computeSprint({
        trades: [...this.trades, ...this.swaps],
        coins: this.coins.values(),
        feeRecipients: this.feeRecipients,
        sprint,
        quoteDecimals: this.chain.quoteDecimals,
        hidden: this.hidden,
      });
      this.sprintRanks = new Map(this.sprintRows.map((r, i) => [r.wallet, i + 1]));
    }
  }

  /** read the blocks mined since the last pass (up to maxChunksPerPass ranges), keep what came back contiguous */
  async pass(): Promise<{ from: bigint; to: bigint; events: number } | null> {
    try {
      this.head = await this.nodes.blockNumber();
      // the day's blocks first, by the blocks' times: it needs no logs, and a node that
      // serves none (a pass that fails below) must not leave the day at the configured guess
      await this.refreshDay();
      const target = this.head - this.chain.lag;
      if (target <= this.last) {
        // nothing mined since (a quiet chain makes no blocks): a pass all the same, and the
        // coins' transfers read on if they are behind
        await this.readTransfers();
        if (await this.readSwaps()) this.recompute();
        this.lastError = null;
        this.passes++;
        this.updatedAt = Math.floor(this.now() / 1000);
        return null;
      }
      const from = this.last + 1n;
      const cap = from + this.nodes.chunk * BigInt(this.maxChunksPerPass) - 1n;
      const to = target < cap ? target : cap;
      const { logs, ok, failed } = await this.nodes.getLogs({ address: this.chain.pad, topics: [PAD_TOPICS] }, from, to);
      const pad = this.chain.pad.toLowerCase();
      // only a stretch that starts where we left off counts; the rest is read again next pass
      const first = stretches(ok).find((s) => s.lo === from);
      if (!first) throw new Error(`no node served blocks ${from}…${to}` + (failed.length ? ` (${failed.length} ranges refused)` : ""));
      const upTo = first.hi;
      const events = logs
        .filter((l) => l.address.toLowerCase() === pad) // the node was asked for the pad's logs; a wrong one is not believed
        .map(decodePadLog)
        .filter((e): e is PadEvent => e !== null && e.block >= from && e.block <= upTo && !this.seen.has(`${e.tx}:${e.logIndex}`))
        .sort(eventOrder);
      this.store.appendEvents(events);
      for (const ev of events) this.apply(ev);
      this.last = upTo;
      this.store.writeMeta(this.meta());
      await this.readTransfers();
      await this.readSwaps();
      this.recompute();
      this.passes++;
      this.updatedAt = Math.floor(this.now() / 1000);
      this.lastError = null;
      return { from, to: upTo, events: events.length };
    } catch (e) {
      this.lastError = (e as Error).message.split("\n")[0];
      throw e;
    }
  }

  /** The coins' transfers from where they were left up to the pad's own block, a stretch a
   *  pass (the coins known by then, in one filter): a failure is noted, never thrown, so the
   *  pad's pass stands and a holder count stays partial until the next pass reads on. */
  private async readTransfers() {
    if (this.transfersLast >= this.last) return;
    const from = this.transfersLast + 1n;
    const cap = from + this.nodes.chunk * BigInt(this.maxChunksPerPass) - 1n;
    const to = this.last < cap ? this.last : cap;
    const coins = [...this.coins.values()].filter((c) => c.createdBlock <= to).map((c) => c.token);
    try {
      if (coins.length) {
        const { logs, ok, failed } = await this.nodes.getLogs({ address: coins, topics: [TRANSFER_TOPIC] }, from, to);
        const first = stretches(ok).find((s) => s.lo === from);
        if (!first) throw new Error(`no node served the coins' transfers ${from}…${to}` + (failed.length ? ` (${failed.length} ranges refused)` : ""));
        const known = new Set<string>(coins);
        const events = logs
          .filter((l) => known.has(l.address.toLowerCase())) // the node was asked for the coins' logs; another's is not believed
          .map(decodeTransferLog)
          .filter((e): e is PadEvent => e !== null && e.block >= from && e.block <= first.hi && !this.seen.has(`${e.tx}:${e.logIndex}`))
          .sort(eventOrder);
        this.store.appendEvents(events);
        for (const ev of events) this.apply(ev);
        this.transfersLast = first.hi;
      } else {
        this.transfersLast = to; // no coin yet: nothing to read there
      }
      this.store.writeMeta(this.meta());
      this.transfersError = null;
    } catch (e) {
      this.transfersError = (e as Error).message.split("\n")[0];
    }
  }

  private ethCall(to: `0x${string}`, data: `0x${string}`): Promise<unknown> {
    return this.nodes.call("eth_call", [{ to, data }, "latest"]);
  }

  /** The pool of every coin graduated by block `upTo`, asked of the chain: the migrator the
   *  pad says it graduated through, the pair that migrator seeded, the side the coin is on.
   *  A few coins a pass; a coin the chain names no pool for (graduated with no migrator set,
   *  a migrator that does not say) is asked about again later. A node that does not answer
   *  throws: the caller reads no swap until every pool in its range is known. */
  private async resolvePools(upTo: bigint) {
    let asked = 0;
    let found = false;
    for (const c of this.coins.values()) {
      if (c.graduatedBlock === null || c.graduatedBlock > upTo || this.pools.has(c.token)) continue;
      const tried = this.noPool.get(c.token);
      if (tried !== undefined && this.passes - tried < NO_POOL_PASSES) continue;
      if (asked++ >= POOLS_PER_PASS) break;
      const none = () => this.noPool.set(c.token, this.passes);
      try {
        const via = addressOf(await this.ethCall(this.chain.pad, callData("graduatedVia", c.token)));
        if (!via || via === ZERO) {
          none();
          continue;
        }
        const pair = addressOf(await this.ethCall(via, callData("pairOf", c.token)));
        if (!pair || pair === ZERO) {
          none();
          continue;
        }
        const token0 = addressOf(await this.ethCall(pair, callData("token0")));
        if (!token0) {
          none();
          continue;
        }
        this.pools.set(c.token, { token: c.token, pair, tokenIsZero: token0 === c.token, via });
        this.noPool.delete(c.token);
        found = true;
      } catch (e) {
        // a contract that does not have the getter answers a revert: no pool to read. Anything
        // else is the node's, and the swaps wait for it
        if (/revert/i.test((e as Error).message)) none();
        else throw e;
      }
    }
    if (found) this.store.savePools([...this.pools.values()]);
  }

  /** Who receives the creator fees of the coins traded in the sprint, where the creator
   *  named another wallet (feeRecipient on the pad; none on a pad without it): a few a pass,
   *  each believed ten minutes. True when one changed. A failure is the next pass's. */
  private async refreshFeeRecipients(): Promise<boolean> {
    const sprint = this.chain.sprint!;
    const end = sprintEnd(sprint);
    const tokens = new Set<string>();
    for (let i = this.trades.length - 1; i >= 0 && this.trades[i].block >= sprint.start; i--) if (this.trades[i].block <= end) tokens.add(this.trades[i].token);
    for (const t of this.swaps) tokens.add(t.token);
    const now = this.now();
    let read = 0;
    let changed = false;
    for (const token of tokens) {
      if (now - (this.feeReadAt.get(token) ?? -FEE_RECIPIENT_MS) < FEE_RECIPIENT_MS) continue;
      if (read++ >= FEE_READS_PER_PASS) break;
      try {
        const a = addressOf(await this.ethCall(this.chain.pad, callData("feeRecipient", token as `0x${string}`)));
        this.feeReadAt.set(token, now);
        if (a && a !== ZERO) {
          if (this.feeRecipients.get(token) !== a) changed = true;
          this.feeRecipients.set(token, a);
        } else if (this.feeRecipients.delete(token)) changed = true;
      } catch (e) {
        if (/revert/i.test((e as Error).message)) this.feeReadAt.set(token, now); // a pad without the getter: the creator alone
        else break;
      }
    }
    return changed;
  }

  /** The swaps in the pools of graduated coins over the sprint's window, a stretch a pass,
   *  from where they were left up to the pad's own block: the pairs' Swap logs and the coins'
   *  Transfer logs in one filter (decodePoolSwaps reads who traded from both). Nothing is
   *  read before the window or after it, and no range in which a coin graduated whose pool
   *  is not known yet. A failure is noted, never thrown, so the pad's pass stands; true when
   *  a swap or a fee recipient changed what the board says. */
  private async readSwaps(): Promise<boolean> {
    const sprint = this.chain.sprint;
    if (!sprint) return false;
    const end = sprintEnd(sprint);
    let changed = false;
    try {
      if (this.last >= sprint.start) changed = await this.refreshFeeRecipients();
      if (this.swapsLast < sprint.start - 1n) this.swapsLast = this.last < sprint.start - 1n ? this.last : sprint.start - 1n;
      const upTo = this.last < end ? this.last : end;
      // the pools are asked for ahead of the window too, so the first block of it finds them known
      await this.resolvePools(this.last);
      if (this.swapsLast >= upTo) {
        this.swapsError = null;
        return changed;
      }
      const from = this.swapsLast + 1n;
      const cap = from + this.nodes.chunk * BigInt(this.maxChunksPerPass) - 1n;
      let to = upTo < cap ? upTo : cap;
      let waiting = 0;
      for (const c of this.coins.values()) {
        if (c.graduatedBlock === null || c.graduatedBlock > to || this.pools.has(c.token) || this.noPool.has(c.token)) continue;
        waiting++;
        if (c.graduatedBlock - 1n < to) to = c.graduatedBlock - 1n;
      }
      if (to < from) throw new Error(`${waiting} graduated coins' pools still to ask the chain for`);
      const pools = [...this.pools.values()];
      if (pools.length) {
        const { logs, ok, failed } = await this.nodes.getLogs({ address: [...pools.map((p) => p.pair), ...pools.map((p) => p.token)], topics: [[SWAP_TOPIC, TRANSFER_TOPIC]] }, from, to);
        const first = stretches(ok).find((s) => s.lo === from);
        if (!first) throw new Error(`no node served the pools' swaps ${from}…${to}` + (failed.length ? ` (${failed.length} ranges refused)` : ""));
        const within = logs.filter((l) => BigInt(l.blockNumber) >= from && BigInt(l.blockNumber) <= first.hi);
        const events = decodePoolSwaps(within, new Map(pools.map((p) => [p.pair, p])), this.chain.pad)
          .filter((e) => !this.seen.has(`${e.tx}:${e.logIndex}`))
          .sort(eventOrder);
        this.store.appendEvents(events);
        for (const ev of events) this.apply(ev);
        if (events.length) changed = true;
        this.swapsLast = first.hi;
      } else {
        this.swapsLast = to; // no pool yet: nothing to read there
      }
      this.store.writeMeta(this.meta());
      this.swapsError = null;
    } catch (e) {
      this.swapsError = (e as Error).message.split("\n")[0];
    }
    return changed;
  }

  /** the times of these blocks, read from the chain and kept; a few a call, the newest first */
  private async stampBlocks(blocks: bigint[]) {
    const need = [...new Set(blocks)].filter((b) => !this.blockTimes.has(b)).slice(-STAMPS_PER_CALL);
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(4, need.length) }, async () => {
        while (next < need.length) {
          const b = need[next++];
          try {
            this.blockTimes.set(b, await this.nodes.blockTime(b));
          } catch {
            /* the next call */
          }
        }
      })
    );
  }

  /** one coin's trades on the pad's curve, oldest first, as the site's feed packs them */
  async coinTrades(address: string): Promise<CoinTradesView> {
    const token = low(address);
    const coin = this.coins.get(token) ?? null;
    const trades = this.trades.filter((t) => t.token === token).sort(eventOrder);
    await this.stampBlocks(trades.map((t) => t.block));
    return {
      chain: this.chain.key,
      chainId: this.chain.chainId,
      token,
      last: this.last.toString(),
      created: coin ? coin.createdBlock.toString() : null,
      graduated: coin?.graduatedBlock?.toString() ?? null,
      trades: trades.map(
        (t): PackedTrade => [t.side, t.wallet, t.quote.toString(), t.tokens.toString(), t.block.toString(), t.tx, this.blockTimes.get(t.block) ?? 0, t.token, "curve", ""]
      ),
      updatedAt: this.updatedAt,
    };
  }

  private day: { at: number; blocks: bigint } | null = null;
  /** How many of the last blocks read were made in the last day, searched by the blocks'
   *  times (lib/points/pace.ts) and kept ten minutes; at the configured pace until a search
   *  has answered. Asked after a pass, never by a request: the search is some thirty reads. */
  dayBlocks(): bigint {
    return this.day?.blocks ?? BigInt(Math.round(86_400 / this.chain.blockSeconds));
  }
  private usual: number | null = null;
  /** The chain's usual seconds a block, for "when does a block come": the median of its last
   *  twelve stretches of some three hours (lib/points/pace.ts), measured with the day; the
   *  configured pace until it has answered. The day's average is not this: a halt of a few
   *  hours stays in it for a day, and the sprint's start read three and a half hours late. */
  paceSeconds(): number {
    return this.usual ?? this.chain.blockSeconds;
  }
  private async refreshDay() {
    if (this.day && this.now() - this.day.at < 600_000) return;
    const timeOf = (n: bigint) => this.nodes.blockTime(n);
    try {
      const blocks = await blocksSince(timeOf, this.last, 86_400, BigInt(Math.round(86_400 / this.chain.blockSeconds)));
      this.day = { at: this.now(), blocks };
      this.usual = (await usualPace(timeOf, this.last, BigInt(Math.round(10_800 / this.chain.blockSeconds)))) ?? this.usual;
    } catch {
      /* the next pass asks again; the day and the pace stay what they were */
    }
  }

  /** the pad's curve trades from block `from` on, every coin together, oldest first, as the
   *  site's feed packs them (the explore cards' day of volumes) */
  async padTrades(from: bigint): Promise<PadTradesView> {
    const trades = this.trades.filter((t) => t.block >= from).sort(eventOrder);
    await this.stampBlocks(trades.map((t) => t.block));
    return {
      chain: this.chain.key,
      chainId: this.chain.chainId,
      token: "all",
      from: from.toString(),
      last: this.last.toString(),
      trades: trades.map(
        (t): PackedTrade => [t.side, t.wallet, t.quote.toString(), t.tokens.toString(), t.block.toString(), t.tx, this.blockTimes.get(t.block) ?? 0, t.token, "curve", ""]
      ),
      updatedAt: this.updatedAt,
    };
  }

  /** whether what the service holds is behind the chain: the coins' transfers behind the pad's
   *  block, or the pad's own block more than one window behind the head (a backfill in progress) */
  private behind(): boolean {
    return this.transfersLast < this.last || this.head - this.last > this.nodes.chunk;
  }

  /** who holds one coin, from its transfers: wallets with a balance, the largest first; the
   *  contracts among the largest (the pad with the unsold supply, the pool, the migrator) are
   *  named, not counted, their code asked for once */
  async coinHolders(address: string): Promise<CoinHoldersView> {
    const token = low(address);
    const coin = this.coins.get(token) ?? null;
    const pad = low(this.chain.pad);
    const held = [...(this.balances.get(token) ?? new Map<`0x${string}`, bigint>()).entries()]
      .filter(([a, b]) => b > 0n && a !== ZERO && a !== DEAD)
      .sort((x, y) => (y[1] > x[1] ? 1 : y[1] < x[1] ? -1 : 0));
    await Promise.all(
      held.slice(0, PROBE).map(async ([a]) => {
        if (a === pad || this.isContract.has(a)) return;
        try {
          const code = await this.nodes.call<string>("eth_getCode", [a, "latest"]);
          this.isContract.set(a, typeof code === "string" && code.length > 2);
        } catch {
          /* unknown: a wallet until known */
        }
      })
    );
    const contract = (a: string) => a === pad || this.isContract.get(a) === true;
    let launched: number | null = null;
    if (coin) {
      await this.stampBlocks([coin.createdBlock]);
      launched = this.blockTimes.get(coin.createdBlock) ?? null;
    }
    return {
      chain: this.chain.key,
      chainId: this.chain.chainId,
      token,
      last: this.transfersLast.toString(),
      created: coin ? coin.createdBlock.toString() : null,
      graduated: coin?.graduatedBlock?.toString() ?? null,
      launched,
      holders: held.filter(([a]) => !contract(a)).length,
      partial: this.behind(),
      top: held.slice(0, TOP).map(([a, b]) => ({ a, b: b.toString(), c: contract(a) })),
      updatedAt: this.updatedAt,
    };
  }

  season(): SeasonView {
    const s = this.effectiveSeason();
    let graduations = 0;
    for (const c of this.coins.values()) if (c.graduatedBlock !== null) graduations++;
    return {
      chain: this.chain.key,
      chainId: this.chain.chainId,
      name: this.chain.name,
      season: s ? { number: s.number, name: s.name, start: s.start.toString(), end: s.end === null ? null : s.end.toString(), rehearsal: s.rehearsal } : null,
      quoteSymbol: this.chain.quoteSymbol,
      rules: {
        version: RULES_VERSION,
        pointsPerQuote: Number(RULES.tradeMilliPerQuote) / 1000,
        holderBonusPct: Number(RULES.holderBonusPct),
        creatorGraduation: Number(RULES.creatorGraduationMilli) / 1000,
        earlyBuyers: RULES.earlyBuyers,
        earlyBuyer: Number(RULES.earlyBuyerMilli) / 1000,
        inviterPct: Number(RULES.inviterPct),
        inviteePct: Number(RULES.inviteePct),
        inviteeDays: RULES.inviteeDays,
      },
      indexed: {
        last: this.last.toString(),
        head: this.head.toString(),
        lagBlocks: Number(this.chain.lag),
        trades: this.trades.length,
        coins: this.coins.size,
        graduations,
        wallets: this.totals.size,
        referrals: this.referrals.size,
        transfersLast: this.transfersLast.toString(),
      },
      updatedAt: this.updatedAt,
      lastError: this.lastError,
    };
  }

  private sprintRow(r: SprintRow, rank: number): SprintRowView {
    return {
      rank,
      wallet: r.wallet,
      points: milliToPoints(r.milli),
      volume: r.volume.toString(),
      fullDays: r.fullDays,
      activeDays: r.activeDays,
      coins: r.coins,
      ticket: r.ticket,
    };
  }

  /** The sprint as it stands: where the chain is in its window, the rules, the board (its
   *  first hundred, or all of it for the winners' script). Null on a chain without one. */
  sprint(full = false): SprintView | null {
    const s = this.chain.sprint;
    if (!s) return null;
    const end = sprintEnd(s);
    const day = sprintDay(s, this.last);
    const unit = 10n ** BigInt(this.chain.quoteDecimals);
    const rows = full ? this.sprintRows : this.sprintRows.slice(0, 100);
    return {
      chain: this.chain.key,
      name: s.name,
      start: s.start.toString(),
      end: end.toString(),
      dayBlocks: s.dayBlocks.toString(),
      days: s.days,
      drawBlock: s.drawBlock.toString(),
      state: this.last < s.start ? "upcoming" : this.last > end ? "ended" : "running",
      day: day === null ? null : day + 1,
      // every block of the window read, the pad's and the pools': the board will not move again
      final: this.last >= end && this.swapsLast >= end,
      last: this.last.toString(),
      swapsLast: this.swapsLast.toString(),
      quoteSymbol: this.chain.quoteSymbol,
      // the chain's usual pace (the configured one until it has been measured)
      blockSeconds: this.paceSeconds(),
      rules: {
        pointsPerQuote: Number(SPRINT_RULES.milliPerQuote) / 1000,
        dailyQuote: Number(SPRINT_RULES.dailyQuote),
        dailyPoints: Number(SPRINT_RULES.dailyMilli) / 1000,
        earlyBuyers: SPRINT_RULES.earlyBuyers,
        graduation: Number(SPRINT_RULES.graduationMilli) / 1000,
        ticketQuote: Number(SPRINT_RULES.ticketQuote),
        ticketDays: SPRINT_RULES.ticketDays,
        ticketCoins: SPRINT_RULES.ticketCoins,
        top: [...SPRINT_RULES.top],
        drawn: SPRINT_RULES.drawn,
        drawnPrize: SPRINT_RULES.drawnPrize,
      },
      wallets: this.sprintRows.length,
      tickets: this.sprintRows.filter((r) => r.ticket).length,
      pools: this.pools.size,
      rows: rows.map((r, i) => this.sprintRow(r, i + 1)),
      capQuote: (SPRINT_RULES.dailyQuote * unit).toString(),
      updatedAt: this.updatedAt,
      swapsError: this.swapsError,
    };
  }

  /** one wallet in the sprint: its row, and what the day in progress still gives it */
  sprintWallet(address: string): SprintWalletView | null {
    const s = this.chain.sprint;
    if (!s) return null;
    const w = low(address);
    const rank = this.sprintRanks.get(w) ?? null;
    const r = rank === null ? null : this.sprintRows[rank - 1];
    const today = sprintDay(s, this.last);
    const sameDay = r !== null && today !== null && r.lastDay === today;
    return {
      wallet: w,
      row: r ? this.sprintRow(r, rank!) : null,
      today:
        today === null
          ? null
          : { day: today + 1, volume: (sameDay ? r.lastDayVolume : 0n).toString(), points: milliToPoints(sameDay ? r.lastDayMilli : 0n) },
    };
  }

  private tradeStats(wallet: string): { trades: number; volume: bigint } {
    return this.stats.get(wallet) ?? { trades: 0, volume: 0n };
  }

  private inviteesOf(wallet: string): { wallet: `0x${string}`; points: number }[] {
    const brought = new Map<`0x${string}`, bigint>();
    for (const r of this.referrals.values()) if (r.inviter.toLowerCase() === wallet) brought.set(r.invitee.toLowerCase() as `0x${string}`, 0n);
    for (const e of this.ledger) if (e.kind === "ref_inviter" && e.wallet === wallet && e.ref) {
      // the invitee is the trader of the referenced trade
      const t = this.tradeByRef(e.ref);
      if (t) brought.set(t.wallet, (brought.get(t.wallet) ?? 0n) + e.milli);
    }
    return [...brought.entries()].map(([w, m]) => ({ wallet: w, points: milliToPoints(m) })).sort((a, b) => b.points - a.points);
  }

  private refIndex: Map<string, Trade> | null = null;
  private refIndexSize = -1;
  private tradeByRef(ref: string): Trade | undefined {
    if (!this.refIndex || this.refIndexSize !== this.trades.length) {
      this.refIndex = new Map(this.trades.map((t) => [`${t.tx}:${t.logIndex}`, t]));
      this.refIndexSize = this.trades.length;
    }
    return this.refIndex.get(ref);
  }

  leaderboard(limit = 100): LeaderboardRow[] {
    const inviteeCount = new Map<string, number>();
    for (const r of this.referrals.values()) {
      const k = r.inviter.toLowerCase();
      inviteeCount.set(k, (inviteeCount.get(k) ?? 0) + 1);
    }
    return this.board.slice(0, Math.max(1, Math.min(limit, 100))).map((r, i) => {
      const s = this.tradeStats(r.wallet);
      return { rank: i + 1, wallet: r.wallet, points: milliToPoints(r.milli), trades: s.trades, volume: s.volume.toString(), invitees: inviteeCount.get(r.wallet) ?? 0 };
    });
  }

  wallet(address: string): WalletView {
    const w = address.toLowerCase() as `0x${string}`;
    const byKind = new Map<LedgerKind, bigint>();
    for (const e of this.ledger) if (e.wallet === w) byKind.set(e.kind, (byKind.get(e.kind) ?? 0n) + e.milli);
    const s = this.tradeStats(w);
    const binding = this.referrals.get(w) ?? null;
    return {
      wallet: w,
      rank: this.ranks.get(w) ?? null,
      points: milliToPoints(this.totals.get(w) ?? 0n),
      byKind: (Object.keys(KIND_LABELS) as LedgerKind[])
        .filter((k) => byKind.has(k))
        .map((k) => ({ kind: k, label: KIND_LABELS[k], points: milliToPoints(byKind.get(k)!) })),
      trades: s.trades,
      volume: s.volume.toString(),
      inviter: binding ? (binding.inviter.toLowerCase() as `0x${string}`) : null,
      invitees: this.inviteesOf(w),
      inviteeBonusUntil: binding ? (binding.block + inviteeBonusBlocks(this.chain.blockSeconds)).toString() : null,
    };
  }

  /** accept an invite: verified, one per wallet, never itself, never a cycle */
  async bindReferral(claim: { invitee: string; inviter: string; signature: string }): Promise<{ status: number; body: Record<string, unknown> }> {
    const season = this.effectiveSeason();
    if (!season) return { status: 404, body: { error: "no season on this chain" } };
    const v = await verifyReferral({ ...claim, chainKey: this.chain.key, seasonNumber: season.number });
    if (!v.ok) return { status: 400, body: { error: v.reason } };
    const invitee = claim.invitee.toLowerCase() as `0x${string}`;
    const inviter = claim.inviter.toLowerCase() as `0x${string}`;
    const existing = this.referrals.get(invitee);
    if (existing) return { status: 409, body: { error: "already invited", inviter: existing.inviter } };
    // no cycle: the inviter's own chain of inviters must not lead back to the invitee, or two
    // wallets would pay each other a share of every trade for good
    if (inviterChainHas(this.referrals, inviter, invitee)) return { status: 409, body: { error: "that wallet was invited by you, or by someone you invited" } };
    const r: Referral = { invitee, inviter, block: this.head > 0n ? this.head : this.last, ts: Math.floor(this.now() / 1000) };
    this.store.appendReferral(r);
    this.referrals.set(invitee, r);
    this.recompute();
    return { status: 201, body: { ok: true, invitee: r.invitee, inviter: r.inviter, block: r.block.toString() } };
  }
}
