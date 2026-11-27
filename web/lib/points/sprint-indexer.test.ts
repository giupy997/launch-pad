// The Sprint end to end against a fake node: a graduated coin's pool asked of
// the chain, its swaps read over the window alone and given to the wallet
// that traded (the recipient of a buy, the sender of the coins on a sell),
// the protocol's own swaps and a creator's trades on their coin left out,
// nothing counted twice across passes and a restart.
//   node --test --experimental-strip-types web/lib/points/sprint-indexer.test.ts
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeAbiParameters, encodeEventTopics, pad as padHex } from "viem";
import type { PointsChain } from "./chains.ts";
import { callData, padEventsAbi, swapAbi, TRANSFER_TOPIC, type RpcLog } from "./decode.ts";
import { ChainIndexer } from "./indexer.ts";
import { Nodes, RpcError, type Transport } from "./scan.ts";
import { Store } from "./store.ts";

const LTC = 10n ** 18n;
const a = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as `0x${string}`;
const PAD = a(0xbad), VIA = a(0x71a), ROUTER = a(0x707), POOL = a(0x9001);
const COIN = a(0xc001), COIN2 = a(0xc002);
const alice = a(0xa1), bob = a(0xb2), carol = a(0xc3), dave = a(0xd4);
const hex = (n: bigint) => `0x${n.toString(16)}` as `0x${string}`;
const word = (x: string) => padHex(x as `0x${string}`, { size: 32 });

const chain: PointsChain = {
  key: "fake",
  chainId: 4441,
  name: "fake chain",
  pad: PAD,
  deployBlock: 1_000n,
  rpcs: ["node"],
  archive: [],
  quoteDecimals: 18,
  quoteSymbol: "zkLTC",
  blockSeconds: 1,
  chunk: 100n,
  lag: 10n,
  hidden: [],
  season: { number: 0, name: "Season 0", start: 1_000n, end: null, rehearsal: true },
  // a week of hundred-block days from block 2,000 (to 2,699)
  sprint: { name: "Sprint", start: 2_000n, dayBlocks: 100n, days: 7, drawBlock: 2_800n },
  explorer: "",
};

type Emitted = { block: bigint; tx: number; logIndex: number; topics: `0x${string}`[]; data: `0x${string}`; address: `0x${string}` };
const emitted: Emitted[] = [];
let txs = 0;
/** the logs of one transaction, in order */
const tx = (block: bigint, logs: { address: `0x${string}`; topics: `0x${string}`[]; data: `0x${string}` }[]) => {
  const id = ++txs;
  logs.forEach((l, i) => emitted.push({ block, tx: id, logIndex: emitted.filter((e) => e.block === block).length + i * 0, ...l }));
  // log indexes are per block: number them after the push
  emitted.filter((e) => e.block === block).forEach((e, i) => (e.logIndex = i));
};
const topic = (name: "TokenCreated" | "Bought" | "Sold" | "Graduated") => encodeEventTopics({ abi: padEventsAbi, eventName: name })[0];
const created = (token: `0x${string}`, creator: `0x${string}`) => ({
  address: PAD,
  topics: [topic("TokenCreated"), word(token), word(creator)],
  data: encodeAbiParameters([{ type: "string" }, { type: "string" }, { type: "bool" }], ["Coin", "COIN", false]),
});
const bought = (token: `0x${string}`, buyer: `0x${string}`, ltc: bigint) => ({
  address: PAD,
  topics: [topic("Bought"), word(token), word(buyer)],
  data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }], [ltc, 1_000n * LTC, 0n]),
});
const graduated = (token: `0x${string}`) => ({ address: PAD, topics: [topic("Graduated"), word(token)], data: encodeAbiParameters([{ type: "uint256" }], [3n * LTC]) });
const transfer = (token: `0x${string}`, from: `0x${string}`, to: `0x${string}`, value: bigint) => ({
  address: token,
  topics: [TRANSFER_TOPIC, word(from), word(to)],
  data: encodeAbiParameters([{ type: "uint256" }], [value]),
});
/** a swap on POOL, where the coin is token0 and the quote token1 */
const swap = (sender: `0x${string}`, to: `0x${string}`, coinsIn: bigint, quoteIn: bigint, coinsOut: bigint, quoteOut: bigint) => ({
  address: POOL,
  topics: [encodeEventTopics({ abi: swapAbi, eventName: "Swap" })[0], word(sender), word(to)],
  data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }], [coinsIn, quoteIn, coinsOut, quoteOut]),
});

let head = 1_000n;
let ethCalls = 0;
const answers = new Map<string, `0x${string}`>([
  [`${PAD}:${callData("graduatedVia", COIN)}`, word(VIA)],
  [`${VIA}:${callData("pairOf", COIN)}`, word(POOL)],
  [`${POOL}:${callData("token0")}`, word(COIN)],
]);
const transport: Transport = async (_url, method, params) => {
  if (method === "eth_blockNumber") return hex(head);
  if (method === "eth_getBlockByNumber") return { timestamp: hex(1_700_000_000n + BigInt((params as [string])[0])) };
  if (method === "eth_call") {
    ethCalls++;
    const { to, data } = (params as [{ to: string; data: string }])[0];
    // an address nobody was named for answers the zero address (no fee recipient, no pool)
    return answers.get(`${to}:${data}`) ?? word(a(0));
  }
  if (method === "eth_getLogs") {
    const p = (params as [{ fromBlock: string; toBlock: string; address: string | string[] }])[0];
    const lo = BigInt(p.fromBlock);
    const hi = BigInt(p.toBlock);
    const addresses = (Array.isArray(p.address) ? p.address : [p.address]).map((x) => x.toLowerCase());
    return emitted
      .filter((e) => e.block >= lo && e.block <= hi && addresses.includes(e.address.toLowerCase()))
      .map((e): RpcLog => ({ address: e.address, topics: e.topics, data: e.data, blockNumber: hex(e.block), transactionHash: `0x${e.tx.toString(16).padStart(64, "0")}`, logIndex: hex(BigInt(e.logIndex)) }));
  }
  throw new RpcError(`unexpected ${method}`);
};

const dir = mkdtempSync(join(tmpdir(), "notus-sprint-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const make = () => new ChainIndexer(chain, new Nodes(chain.rpcs, chain.chunk, { transport, sleep: async () => {} }), new Store(join(dir, "fake")), { now: () => 1_700_000_000_000 });

test("the pools' swaps of the window are read once, each given to the wallet that traded", async () => {
  // before the window: carol's coin, alice its first buyer, a graduation into POOL, a pool trade nobody counts
  tx(1_010n, [created(COIN, carol)]);
  tx(1_020n, [bought(COIN, alice, 3n * LTC)]);
  tx(1_040n, [graduated(COIN)]);
  tx(1_500n, [swap(ROUTER, bob, 0n, 5n * LTC, 9n * LTC, 0n)]);
  tx(1_600n, [created(COIN2, carol)]);
  // the window, day 1
  tx(2_010n, [swap(ROUTER, bob, 0n, 1n * LTC, 100n * LTC, 0n)]); // bob buys in the pool with 1 zkLTC
  tx(2_020n, [transfer(COIN, alice, POOL, 200n * LTC), swap(ROUTER, ROUTER, 200n * LTC, 0n, 0n, 2n * LTC)]); // alice sells for 2 zkLTC: the router is the swap's recipient
  tx(2_030n, [swap(VIA, PAD, 0n, 1n * LTC, 100n * LTC, 0n)]); // the migrator buys back for the pad: nobody's trade
  tx(2_040n, [swap(ROUTER, carol, 0n, 1n * LTC, 100n * LTC, 0n)]); // the creator on her own coin
  tx(2_050n, [bought(COIN2, dave, 1n * LTC)]); // a curve trade in the window
  head = 2_200n; // lag 10: indexable to 2,190

  const ix = make();
  await ix.pass();
  assert.equal(ix.last, 2_190n);
  assert.equal(ix.swapsLast, 2_190n, ix.swapsError ?? "");
  assert.equal(ix.swapsError, null);
  assert.equal(ix.pools.get(COIN)?.pair, POOL);
  assert.equal(ix.pools.get(COIN)?.tokenIsZero, true);
  assert.deepEqual(
    ix.swaps.map((s) => [s.block, s.wallet, s.side, s.quote]),
    [
      [2_010n, bob, "buy", 1n * LTC],
      [2_020n, alice, "sell", 2n * LTC],
      [2_040n, carol, "buy", 1n * LTC], // read as a swap; the rules leave it out
    ],
    "the swap before the window is not read, the migrator's is nobody's"
  );
  // alice: first buyer of the coin, 2 units at double are the day's 60. bob: its second buyer, 1 unit at double.
  // dave: first buyer of the second coin on its curve, 1 unit at double. carol: her own coin, nothing.
  assert.deepEqual(
    ix.sprintRows.map((r) => [r.wallet, r.milli, r.volume]),
    [
      [alice, 60_000n, 2n * LTC],
      [bob, 40_000n, 1n * LTC],
      [dave, 40_000n, 1n * LTC],
    ]
  );
  const view = ix.sprint()!;
  assert.equal(view.state, "running");
  assert.equal(view.day, 2);
  assert.equal(view.final, false);
  assert.equal(view.end, "2699");
  assert.equal(view.rows.length, 3);
  assert.deepEqual(ix.sprintWallet(alice)!.row, { rank: 1, wallet: alice, points: 60, volume: (2n * LTC).toString(), fullDays: 0, activeDays: 1, coins: 1, ticket: false });
  assert.deepEqual(ix.sprintWallet(alice)!.today, { day: 2, volume: "0", points: 0 }, "a new day: nothing of it yet");
  // the season's board is the curve's alone: no pool swap in it
  assert.equal(ix.trades.length, 2);

  // a second pass with nothing new counts nothing again
  const calls = ethCalls;
  await ix.pass();
  assert.equal(ix.swaps.length, 3);
  assert.equal(ix.sprintRows[0].milli, 60_000n);

  // a restart reads the swaps and the pool from disk: the chain is not asked for the pool again
  const again = make();
  assert.equal(again.swaps.length, 3);
  assert.equal(again.swapsLast, 2_190n);
  assert.equal(again.pools.get(COIN)?.pair, POOL);
  assert.deepEqual(again.sprintRows.map((r) => r.wallet), [alice, bob, dave]);
  assert.ok(ethCalls - calls <= 3, "only the fee recipients of the coins traded are asked again");
});

test("a coin that graduates in the window: no swap is read past it until its pool is known; the end closes the board", async () => {
  // COIN2 graduates on day 3 into a pool the chain cannot name yet (the node answers nothing)
  const POOL2 = a(0x9002);
  tx(2_210n, [graduated(COIN2)]);
  head = 2_400n;
  const ix = make();
  await ix.pass();
  // COIN2's pool is asked for and the chain names none: noted, asked again later, the swaps go on
  assert.equal(ix.pools.has(COIN2), false);
  assert.equal(ix.swapsLast, 2_390n, ix.swapsError ?? "");
  // carol created COIN2 and it graduated in the window: 100 points, once
  assert.equal(ix.sprintRows.find((r) => r.wallet === carol)?.milli, 100_000n);
  // the end: the head far past it, the window read whole, the board final
  head = 3_000n;
  await ix.pass();
  const view = ix.sprint()!;
  assert.equal(view.state, "ended");
  assert.equal(view.final, true);
  assert.equal(ix.swapsLast, 2_699n, "nothing is read after the window's last block");
  void POOL2;
});
