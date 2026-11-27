// The pad's logs that the points read, and nothing else: a coin and its
// creator, a trade, a graduation, a freeze announced or withdrawn. The same
// signatures on every pad the site reads (v7.7 on Liteforge, v12 on Base; a
// pad without the withdrawal event simply never emits it).

import { decodeEventLog, encodeEventTopics, encodeFunctionData, parseAbi } from "viem";

export const padEventsAbi = parseAbi([
  "event TokenCreated(address indexed token, address indexed creator, string name, string symbol, bool feesToHolders)",
  "event Bought(address indexed token, address indexed buyer, uint256 ethIn, uint256 tokensOut, uint256 fee)",
  "event Sold(address indexed token, address indexed seller, uint256 tokensIn, uint256 ethOut, uint256 fee)",
  "event Graduated(address indexed token, uint256 raisedEth)",
  "event FreezeAnnounced(uint256 freezeBlock)",
  "event FreezeCancelled()",
]);

const topic = (eventName: "TokenCreated" | "Bought" | "Sold" | "Graduated" | "FreezeAnnounced" | "FreezeCancelled") =>
  encodeEventTopics({ abi: padEventsAbi, eventName })[0];

export const TOPICS = {
  created: topic("TokenCreated"),
  bought: topic("Bought"),
  sold: topic("Sold"),
  graduated: topic("Graduated"),
  freeze: topic("FreezeAnnounced"),
  freezeCancelled: topic("FreezeCancelled"),
} as const;

/** the topic0 filter for one eth_getLogs over the pad */
export const PAD_TOPICS: `0x${string}`[] = [TOPICS.created, TOPICS.bought, TOPICS.sold, TOPICS.graduated, TOPICS.freeze, TOPICS.freezeCancelled];

/** a coin's ERC-20 Transfer: who holds a coin is read from these, every coin of the pad at once */
export const transferAbi = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"]);
export const TRANSFER_TOPIC = encodeEventTopics({ abi: transferAbi, eventName: "Transfer" })[0];

/** a pool's Swap (Uniswap v2): what a graduated coin trades through. Read for the Sprint
 *  alone (lib/points/sprint.ts): the season scores the pad's curve. */
export const swapAbi = parseAbi(["event Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)"]);
export const SWAP_TOPIC = encodeEventTopics({ abi: swapAbi, eventName: "Swap" })[0];

/** A graduated coin's pool: the pair the pad's migrator seeded for it (`via`), and which side
 *  of it the coin is. Asked of the chain once (graduatedVia on the pad, pairOf on that
 *  migrator, token0 on the pair), never taken from a request. */
export type PoolRef = { token: `0x${string}`; pair: `0x${string}`; tokenIsZero: boolean; via: `0x${string}` };

const readsAbi = parseAbi([
  "function graduatedVia(address) view returns (address)",
  "function pairOf(address) view returns (address)",
  "function token0() view returns (address)",
  "function feeRecipient(address) view returns (address)",
]);
/** the calldata of one of the reads above, for eth_call */
export function callData(functionName: "graduatedVia" | "pairOf" | "feeRecipient", token: `0x${string}`): `0x${string}`;
export function callData(functionName: "token0"): `0x${string}`;
export function callData(functionName: "graduatedVia" | "pairOf" | "feeRecipient" | "token0", token?: `0x${string}`): `0x${string}` {
  return functionName === "token0"
    ? encodeFunctionData({ abi: readsAbi, functionName })
    : encodeFunctionData({ abi: readsAbi, functionName, args: [token!] });
}
/** the address an eth_call answered (one word), lowercase; null for anything else */
export function addressOf(result: unknown): `0x${string}` | null {
  return typeof result === "string" && /^0x[0-9a-fA-F]{64}$/.test(result) ? (`0x${result.slice(26).toLowerCase()}` as `0x${string}`) : null;
}

/** an eth_getLogs entry as the node returns it */
export type RpcLog = {
  address: `0x${string}`;
  topics: `0x${string}`[];
  data: `0x${string}`;
  blockNumber: `0x${string}`;
  transactionHash: `0x${string}`;
  logIndex: `0x${string}`;
  removed?: boolean;
};

export type PadEvent =
  | { kind: "created"; block: bigint; logIndex: number; tx: `0x${string}`; token: `0x${string}`; creator: `0x${string}` }
  | {
      kind: "bought" | "sold";
      block: bigint;
      logIndex: number;
      tx: `0x${string}`;
      token: `0x${string}`;
      wallet: `0x${string}`;
      quote: bigint;
      tokens: bigint;
    }
  | { kind: "graduated"; block: bigint; logIndex: number; tx: `0x${string}`; token: `0x${string}`; raised: bigint }
  | { kind: "freeze"; block: bigint; logIndex: number; tx: `0x${string}`; freezeBlock: bigint }
  | { kind: "freezeCancelled"; block: bigint; logIndex: number; tx: `0x${string}` }
  /** a coin's Transfer (the coin is the log's address): the mint to the pad at birth, a buy, a
   *  sell, a migration's delivery, a pool's swap, a burn; balances are the sum of these */
  | { kind: "transfer"; block: bigint; logIndex: number; tx: `0x${string}`; token: `0x${string}`; from: `0x${string}`; to: `0x${string}`; value: bigint }
  /** a swap in a graduated coin's pool, with the wallet it is the trade of (decodePoolSwaps) */
  | {
      kind: "swap";
      block: bigint;
      logIndex: number;
      tx: `0x${string}`;
      token: `0x${string}`;
      pair: `0x${string}`;
      wallet: `0x${string}`;
      side: "buy" | "sell";
      quote: bigint;
      tokens: bigint;
    };

const low = (a: string) => a.toLowerCase() as `0x${string}`;

/** one log into one event; null for a log of another kind (or a removed one) */
export function decodePadLog(log: RpcLog): PadEvent | null {
  if (log.removed) return null;
  const t0 = log.topics[0];
  if (!t0) return null;
  const base = { block: BigInt(log.blockNumber), logIndex: Number(BigInt(log.logIndex)), tx: log.transactionHash };
  const topics = log.topics as [`0x${string}`, ...`0x${string}`[]];
  try {
    if (t0 === TOPICS.created) {
      const d = decodeEventLog({ abi: padEventsAbi, eventName: "TokenCreated", data: log.data, topics });
      return { kind: "created", ...base, token: low(d.args.token), creator: low(d.args.creator) };
    }
    if (t0 === TOPICS.bought) {
      const d = decodeEventLog({ abi: padEventsAbi, eventName: "Bought", data: log.data, topics });
      return { kind: "bought", ...base, token: low(d.args.token), wallet: low(d.args.buyer), quote: d.args.ethIn, tokens: d.args.tokensOut };
    }
    if (t0 === TOPICS.sold) {
      const d = decodeEventLog({ abi: padEventsAbi, eventName: "Sold", data: log.data, topics });
      return { kind: "sold", ...base, token: low(d.args.token), wallet: low(d.args.seller), quote: d.args.ethOut, tokens: d.args.tokensIn };
    }
    if (t0 === TOPICS.graduated) {
      const d = decodeEventLog({ abi: padEventsAbi, eventName: "Graduated", data: log.data, topics });
      return { kind: "graduated", ...base, token: low(d.args.token), raised: d.args.raisedEth };
    }
    if (t0 === TOPICS.freeze) {
      const d = decodeEventLog({ abi: padEventsAbi, eventName: "FreezeAnnounced", data: log.data, topics });
      return { kind: "freeze", ...base, freezeBlock: d.args.freezeBlock };
    }
    if (t0 === TOPICS.freezeCancelled) {
      decodeEventLog({ abi: padEventsAbi, eventName: "FreezeCancelled", data: log.data, topics }); // the shape check
      return { kind: "freezeCancelled", ...base };
    }
  } catch {
    return null; // a log with this topic but another shape: not ours
  }
  return null;
}

/** one Transfer log of a coin into one event; null for anything else (a log of another shape, a removed one) */
export function decodeTransferLog(log: RpcLog): PadEvent | null {
  if (log.removed || log.topics[0] !== TRANSFER_TOPIC || log.topics.length !== 3) return null;
  const topics = log.topics as [`0x${string}`, ...`0x${string}`[]];
  try {
    const d = decodeEventLog({ abi: transferAbi, eventName: "Transfer", data: log.data, topics });
    return {
      kind: "transfer",
      block: BigInt(log.blockNumber),
      logIndex: Number(BigInt(log.logIndex)),
      tx: log.transactionHash,
      token: low(log.address),
      from: low(d.args.from),
      to: low(d.args.to),
      value: d.args.value,
    };
  } catch {
    return null;
  }
}

export const eventOrder = (a: { block: bigint; logIndex: number }, b: { block: bigint; logIndex: number }) =>
  a.block === b.block ? a.logIndex - b.logIndex : a.block < b.block ? -1 : 1;

/** The swaps among `logs` in the pools of `pools` (keyed by the pair, lowercase), each with
 *  the wallet that traded. `logs` holds the pairs' Swap logs and the coins' Transfer logs of
 *  the same blocks: a buy is the trade of the swap's recipient (the router sends the coins
 *  straight to the buyer); a sell is the trade of whoever sent the coins into the pair in
 *  the same transaction, just before the swap (the swap's recipient is the router, which
 *  unwraps the quote on the way to the seller, so it does not say). A swap by the pad or by
 *  the pool's migrator (a buyback, a harvest, a nudge at seeding) is the protocol's, nobody's
 *  trade; one with both sides in, or neither out, is no trade either. */
export function decodePoolSwaps(logs: RpcLog[], pools: Map<string, PoolRef>, pad: `0x${string}`): PadEvent[] {
  const padLow = low(pad);
  const byToken = new Map<string, PoolRef>();
  for (const p of pools.values()) byToken.set(p.token, p);
  // the coins sent into a pair, by transaction: who a sell is the trade of
  const sent = new Map<string, { pair: string; from: `0x${string}`; logIndex: number; used: boolean }[]>();
  for (const l of logs) {
    if (l.removed || l.topics[0] !== TRANSFER_TOPIC || l.topics.length !== 3) continue;
    const pool = byToken.get(low(l.address));
    if (!pool) continue;
    const to = low(`0x${l.topics[2].slice(26)}`);
    if (to !== pool.pair) continue;
    const list = sent.get(l.transactionHash) ?? [];
    list.push({ pair: pool.pair, from: low(`0x${l.topics[1].slice(26)}`), logIndex: Number(BigInt(l.logIndex)), used: false });
    sent.set(l.transactionHash, list);
  }
  const out: PadEvent[] = [];
  for (const l of logs) {
    if (l.removed || l.topics[0] !== SWAP_TOPIC) continue;
    const pool = pools.get(low(l.address));
    if (!pool) continue;
    let a: { sender: `0x${string}`; amount0In: bigint; amount1In: bigint; amount0Out: bigint; amount1Out: bigint; to: `0x${string}` };
    try {
      a = decodeEventLog({ abi: swapAbi, eventName: "Swap", data: l.data, topics: l.topics as [`0x${string}`, ...`0x${string}`[]] }).args;
    } catch {
      continue; // a log with this topic but another shape: not a pair's swap
    }
    const [tokensIn, quoteIn] = pool.tokenIsZero ? [a.amount0In, a.amount1In] : [a.amount1In, a.amount0In];
    const [tokensOut, quoteOut] = pool.tokenIsZero ? [a.amount0Out, a.amount1Out] : [a.amount1Out, a.amount0Out];
    const logIndex = Number(BigInt(l.logIndex));
    const base = { kind: "swap" as const, block: BigInt(l.blockNumber), logIndex, tx: l.transactionHash, token: pool.token, pair: pool.pair };
    const protocol = (w: string) => w === padLow || w === pool.via || w === pool.pair || /^0x0{40}$/.test(w);
    if (protocol(low(a.sender))) continue;
    if (quoteIn > 0n && tokensOut > 0n && tokensIn === 0n) {
      const wallet = low(a.to);
      if (!protocol(wallet)) out.push({ ...base, wallet, side: "buy", quote: quoteIn, tokens: tokensOut });
    } else if (tokensIn > 0n && quoteOut > 0n && quoteIn === 0n) {
      // the last transfer of the coin into this pair before the swap, not yet matched to one
      const from = (sent.get(l.transactionHash) ?? []).filter((s) => s.pair === pool.pair && s.logIndex < logIndex && !s.used).pop();
      if (!from) continue;
      from.used = true;
      if (!protocol(from.from)) out.push({ ...base, wallet: from.from, side: "sell", quote: quoteOut, tokens: tokensIn });
    }
  }
  return out;
}
