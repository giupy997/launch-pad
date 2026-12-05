// The pool swaps a scan names as the protocol's own, against a fake node that
// answers eth_getLogs with made-up Swap logs and eth_call with the pad's
// migrator: a harvest (the migrator sells to itself), a buyback (it buys for
// the pad), a nudge (it buys for itself: a plain buy, no name), a trader's
// swap through the router; the migrator asked of the pad once and kept, or
// taken from the ref; the packed form carrying the kind, and tolerating the
// form before it.
//   node --test --experimental-strip-types web/lib/trades/scan.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { encodeAbiParameters, encodeEventTopics, numberToHex, parseAbiItem, toFunctionSelector } from "viem";
import { cooldownMs, isQuota, isThrottle, isTinyCap, packTrades, scanTrades, unpackTrades, type PackedTrade, type PoolRef, type ScanTarget, type Trade } from "./scan.ts";

const PAD = "0x000000000000000000000000000000000000ad00" as const;
const MIGRATOR = "0x00000000000000000000000000000000000000a1" as const;
const ROUTER = "0x00000000000000000000000000000000000000b2" as const;
const WALLET = "0x00000000000000000000000000000000000000c3" as const;
const TOKEN = "0x0000000000000000000000000000000000000c01" as const;
const PAIR = "0x0000000000000000000000000000000000000fa1" as const;
const QUOTE = 10n ** 8n; // a cbLTC
const COIN = 10n ** 18n;

const swapEvent = parseAbiItem(
  "event Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)"
);
const graduatedVia = toFunctionSelector("graduatedVia(address)");

type Swap = { sender: `0x${string}`; to: `0x${string}`; tokensIn: bigint; quoteIn: bigint; tokensOut: bigint; quoteOut: bigint; block: number; index: number };

/** a Swap log of the pair, the coin as token0 */
function swapLog(s: Swap) {
  const [sender, to] = [s.sender, s.to];
  return {
    address: PAIR,
    topics: encodeEventTopics({ abi: [swapEvent], args: { sender, to } }),
    data: encodeAbiParameters(
      [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }],
      [s.tokensIn, s.quoteIn, s.tokensOut, s.quoteOut]
    ),
    blockNumber: numberToHex(s.block),
    transactionHash: `0x${(s.block * 100 + s.index).toString(16).padStart(64, "0")}`,
    logIndex: numberToHex(s.index),
  };
}

/** a node that holds these swaps of the pair, no trades of the pad, and the pad's answer to graduatedVia */
function fakeNode(swaps: Swap[], calls: { getLogs: number; call: number }): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { id, method, params } = JSON.parse(body) as { id: number; method: string; params: unknown[] };
      let result: unknown;
      if (method === "eth_getLogs") {
        calls.getLogs++;
        const f = params[0] as { address: string | string[]; fromBlock: string; toBlock: string };
        const lo = Number(BigInt(f.fromBlock));
        const hi = Number(BigInt(f.toBlock));
        const named = ([] as string[]).concat(f.address).map((a) => a.toLowerCase());
        result = named.includes(PAIR.toLowerCase()) ? swaps.filter((s) => s.block >= lo && s.block <= hi).map(swapLog) : [];
      } else if (method === "eth_call") {
        calls.call++;
        const c = params[0] as { to: string; data: string };
        assert.equal(c.to.toLowerCase(), PAD.toLowerCase());
        assert.equal(c.data.slice(0, 10), graduatedVia);
        assert.equal(c.data.slice(10), TOKEN.slice(2).toLowerCase().padStart(64, "0"));
        result = `0x${MIGRATOR.slice(2).toLowerCase().padStart(64, "0")}`;
      } else {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: `no ${method} here` } }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const a = server.address() as { port: number };
      resolve({ server, url: `http://127.0.0.1:${a.port}` });
    });
  });
}

const swaps: Swap[] = [
  // a wallet buys through the router
  { sender: ROUTER, to: WALLET, tokensIn: 0n, quoteIn: QUOTE, tokensOut: 1000n * COIN, quoteOut: 0n, block: 3, index: 2 },
  // a harvest: the migrator sells the fee buckets to itself
  { sender: MIGRATOR, to: MIGRATOR, tokensIn: 50n * COIN, quoteIn: 0n, tokensOut: 0n, quoteOut: QUOTE / 20n, block: 4, index: 7 },
  // a buyback: the migrator buys with the burn pot, the coins go to the pad
  { sender: MIGRATOR, to: PAD, tokensIn: 0n, quoteIn: QUOTE / 10n, tokensOut: 90n * COIN, quoteOut: 0n, block: 5, index: 1 },
  // a nudge at seeding: the migrator buys for itself; a buy, not named
  { sender: MIGRATOR, to: MIGRATOR, tokensIn: 0n, quoteIn: QUOTE / 100n, tokensOut: 9n * COIN, quoteOut: 0n, block: 6, index: 3 },
  // a wallet sells through the router
  { sender: ROUTER, to: WALLET, tokensIn: 200n * COIN, quoteIn: 0n, tokensOut: 0n, quoteOut: QUOTE / 5n, block: 7, index: 4 },
];

let chainId = 990_000; // a fresh one per test: the scan keeps its node sets and migrators per chain
async function withNode<T>(fn: (t: ScanTarget, calls: { getLogs: number; call: number }) => Promise<T>): Promise<T> {
  const calls = { getLogs: 0, call: 0 };
  const { server, url } = await fakeNode(swaps, calls);
  try {
    return await fn({ chainId: ++chainId, urls: [url], chunk: 1_000n }, calls);
  } finally {
    server.close();
  }
}

test("the migrator's own swaps are named, a trader's and a nudge are not", async () => {
  await withNode(async (t, calls) => {
    const pool: PoolRef = { token: TOKEN, pair: PAIR, tokenIsZero: true };
    const scan = await scanTrades(t, PAD, TOKEN, 1n, 10n, [pool]);
    assert.equal(scan.truncated, false);
    const brief = scan.trades.map((x) => [x.type, x.kind ?? "", x.trader.toLowerCase()]);
    assert.deepEqual(brief, [
      ["buy", "", WALLET.toLowerCase()],
      ["sell", "harvest", MIGRATOR.toLowerCase()],
      ["buy", "buyback", PAD.toLowerCase()],
      ["buy", "", MIGRATOR.toLowerCase()],
      ["sell", "", WALLET.toLowerCase()],
    ]);
    // a harvest is still a sell on the DEX: its amounts are the swap's
    const harvest = scan.trades[1];
    assert.equal(harvest.venue, "pool");
    assert.equal(harvest.tokens, 50n * COIN);
    assert.equal(harvest.eth, QUOTE / 20n);
    // the pad asked once for the migrator, and not again on the next scan
    assert.equal(calls.call, 1);
    await scanTrades(t, PAD, TOKEN, 11n, 20n, [pool]);
    assert.equal(calls.call, 1);
  });
});

test("the swaps of every pool come in one request, each told by its pair", async () => {
  await withNode(async (t, calls) => {
    const other = "0x00000000000000000000000000000000000000b2" as const;
    const otherPair = "0x00000000000000000000000000000000000000c3" as const;
    const pools: PoolRef[] = [
      { token: TOKEN, pair: PAIR, tokenIsZero: true, migrator: MIGRATOR },
      { token: other, pair: otherPair, tokenIsZero: true, migrator: MIGRATOR },
    ];
    const scan = await scanTrades(t, PAD, null, 1n, 10n, pools);
    assert.equal(scan.truncated, false);
    // one request for the pad's own trades, one for both pools' swaps
    assert.equal(calls.getLogs, 2);
    assert.equal(calls.call, 0);
    // the node holds swaps of the first pair only: they are that coin's, none the other's
    assert.equal(scan.trades.length, swaps.length);
    for (const x of scan.trades) assert.equal(x.token.toLowerCase(), TOKEN.toLowerCase());
  });
});

test("a node that keeps the history gives a longer span in one request; without one the ranges go as far as ever", async () => {
  await withNode(async (t, calls) => {
    const pool: PoolRef = { token: TOKEN, pair: PAIR, tokenIsZero: true, migrator: MIGRATOR };
    // fifty chunks of 1,000 reach back 50,000 blocks; the wide span asks for 150,000
    const far = await scanTrades({ ...t, archive: t.urls, wideSpan: 150_000n }, PAD, TOKEN, 1n, 200_000n, [pool]);
    assert.equal(far.first, 50_001n);
    assert.equal(far.last, 200_000n);
    assert.equal(far.truncated, true); // the coin's first 50,000 blocks are not in it
    assert.equal(calls.getLogs, 2); // the pad's trades and the pool's swaps, one request each
  });
  await withNode(async (t) => {
    const near = await scanTrades({ ...t, wideSpan: 150_000n }, PAD, TOKEN, 1n, 200_000n, []);
    assert.equal(near.first, 150_001n); // no archive node: the fifty chunks, whatever the wide span
  });
});

test("a ref that names the migrator spares the pad the question", async () => {
  await withNode(async (t, calls) => {
    const scan = await scanTrades(t, PAD, null, 1n, 10n, [{ token: TOKEN, pair: PAIR, tokenIsZero: true, migrator: MIGRATOR }]);
    assert.equal(calls.call, 0);
    assert.deepEqual(
      scan.trades.map((x) => x.kind ?? ""),
      ["", "harvest", "buyback", "", ""]
    );
  });
});

test("the coin on the pair's other side reads the same", async () => {
  await withNode(async (t) => {
    // the same logs, the coin now token1: amount0 is the quote, amount1 the coin
    const scan = await scanTrades(t, PAD, TOKEN, 1n, 10n, [{ token: TOKEN, pair: PAIR, tokenIsZero: false, migrator: MIGRATOR }]);
    // every swap now reads with the sides crossed: the harvest (coins in, quote out) becomes quote in, coins out
    assert.deepEqual(
      scan.trades.map((x) => [x.type, x.kind ?? ""]),
      [
        ["sell", ""],
        ["buy", ""], // the migrator "buying" for itself: a nudge's shape
        ["sell", ""], // coins in, quote out to the pad: not a harvest (the quote did not go to the migrator)
        ["sell", "harvest"],
        ["buy", ""],
      ]
    );
  });
});

test("the packed form carries the kind, and reads the form before it", () => {
  const trade: Trade = {
    type: "sell",
    token: TOKEN,
    trader: MIGRATOR,
    eth: 5n,
    tokens: 7n,
    block: 9n,
    tx: "0x01",
    timestamp: 1,
    venue: "pool",
    kind: "harvest",
  };
  const plain: Trade = { ...trade, type: "buy", trader: WALLET, kind: undefined };
  delete plain.kind;
  const packed = packTrades([trade, plain]);
  assert.equal(packed[0][9], "harvest");
  assert.equal(packed[1][9], "");
  const back = unpackTrades(packed);
  assert.deepEqual(back[0], trade);
  assert.deepEqual(back[1], plain);
  assert.equal("kind" in back[1], false);
  // nine elements, as the edge may still hold them: no kind
  const old = packed[0].slice(0, 9) as PackedTrade;
  assert.equal("kind" in unpackTrades([old])[0], false);
});

test("a node's refusals are told apart: the key's, a burst's, a cap too small to scan with", () => {
  // the texts the nodes of Base gave on 2026-12-05
  const quota = "RPC Request failed. Details: Monthly capacity limit exceeded. Visit the dashboard to upgrade your scaling policy.";
  const burst = "Your app has exceeded its compute units per second capacity. Status: 429";
  assert.equal(isQuota(quota), true);
  assert.equal(isQuota("HTTP request failed. Status: 401 Details: Must be authenticated!"), true);
  assert.equal(isQuota(burst), false);
  assert.equal(isThrottle(burst), true);
  assert.equal(isThrottle("RPC Request failed. Details: request limit reached"), true);
  assert.equal(isTinyCap("eth_getLogs is limited to 0 - 50 blocks range"), true);
  assert.equal(isTinyCap("ranges over 100 blocks are not supported on free plan"), true);
  // a cap a scan can work with is a range to cut, not a node to leave
  assert.equal(isTinyCap("eth_getLogs is limited to a 2,000 range"), false);
  assert.equal(isTinyCap("ranges over 10000 blocks are not supported"), false);
});

test("a node sits out longer each time it refuses again, a minute at most, and five for its key", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map((n) => cooldownMs(n, false)), [4_000, 8_000, 16_000, 32_000, 60_000, 60_000]);
  assert.equal(cooldownMs(1, true), 300_000);
});

test("a keyed node whose quota is spent is asked once, and the scan is served by the next", async () => {
  let keyedAsked = 0;
  const keyed = createServer((_req, res) => {
    keyedAsked++;
    res.writeHead(429, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: 429, message: "Monthly capacity limit exceeded." } }));
  });
  await new Promise<void>((r) => keyed.listen(0, "127.0.0.1", r));
  const address = keyed.address();
  const keyedUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  const calls = { getLogs: 0, call: 0 };
  const node = await fakeNode(swaps, calls);
  try {
    const t: ScanTarget = { chainId: 990_077, urls: [keyedUrl, node.url], chunk: 1_000n };
    const got = await scanTrades(t, PAD, TOKEN, 1n, 10_000n, [{ token: TOKEN, pair: PAIR, tokenIsZero: true, migrator: MIGRATOR }], 2);
    assert.equal(got.trades.length, swaps.length);
    assert.equal(got.last, 10_000n);
    // the ranges went to the second node; the first heard a couple before it sat out (two
    // requests are in flight at once), not one a range
    assert.ok(keyedAsked <= 4, `the keyed node was asked ${keyedAsked} times`);
    assert.ok(calls.getLogs >= 10);
  } finally {
    keyed.close();
    node.server.close();
  }
});
