// The pad's books, for the watch: what a pad holds of each quote asset
// against what it owes, read at one block, and whether anything left it
// between two readings that no event accounts for.
//
// What a pad owes in a quote asset, by its own state:
//   - every coin's curve reserve (curves(token).realEth; zero once the coin's
//     reserve went to its pool),
//   - every coin's burn pot and liquidity pot,
//   - every creator's fees not yet claimed (creatorFees(recipient, asset)),
//   - every holder's cashback not yet claimed.
// The first three are read whole in a few calls. The cashback is not: it is
// one figure per holder of every coin with a holders' share, and the pad
// keeps no total. So the watch does not sum it; it watches the margin.
//
// The margin is what the pad holds over reserves, pots and creator fees: it
// is what covers the cashback (and the accumulator's rounding, which stays
// in the pad). Every path through the pad either leaves it alone (a trade:
// what comes in or goes out is booked to the reserve, the pots, the creator
// or paid to the treasury; a graduation, a buyback, a creator's claim, a
// migrateOut: the asset and the entry leave together), raises it (the
// holders' share of a fee), or lowers it by exactly the amount of an event:
// CashbackClaimed. A margin that falls by more than the cashback claimed
// since the last reading is quote that left the pad, or a debt that entered
// its books, without a reason: an exploit's signature, whatever the bug.
// A margin under zero is a pad that cannot pay reserves, pots and creators
// even before any cashback.
//
// Three entries need more than the two readings (explainedBy): a creator's
// fees claimed by a recipient the last reading did not know, the fees of a
// recipient first read now, and a coin migrated in with its reserve
// (TokenMigrated), whose quote is deposited apart from the call that books
// it.
//
// Pure functions and one reader; no key, nothing sent. ops/watch.mjs calls
// them once a pass. SECURITY.md, the 2026-11-13 review, has the pad's books
// summed by hand, cashback included, on 2026-11-14.
import { parseAbi } from "../web/node_modules/viem/_esm/index.js";

const NATIVE = "0x0000000000000000000000000000000000000000";

export const BOOK_VIEWS = parseAbi([
  "function tokenCount() view returns (uint256)",
  "function allTokens(uint256) view returns (address)",
  "function curves(address) view returns (uint256 vEth, uint256 vToken, uint256 realEth, uint256 sold, bool graduated, address creator, address quoteAsset)",
  "function burnPot(address) view returns (uint256)",
  "function liquidityPot(address) view returns (uint256)",
  "function feeRecipient(address) view returns (address)",
  "function creatorFees(address recipient, address asset) view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
]);

/** the pad's events that move the margin or name who may be owed */
export const FLOW_EVENTS = parseAbi([
  "event CashbackClaimed(address indexed token, address indexed holder, uint256 amount)",
  "event CreatorFeesClaimed(address indexed creator, uint256 amount)",
  "event FeeRecipientUpdated(address indexed token, address indexed recipient)",
  "event TokenMigrated(address indexed token, address indexed creator, uint256 virtualQuote, uint256 realQuote, uint256 sold)",
]);

const low = (a) => a.toLowerCase();
const big = (v) => BigInt(v ?? 0);

/** A pad's books at `block`. `known` is the last reading (or nothing): its
 *  coins are not listed again and its recipients stay in the list, since one
 *  who is no longer a coin's recipient may still have fees to claim.
 *  `named` are recipients the pad's logs named since (namedIn). Figures are
 *  decimal strings, so the reading goes into a JSON state as it is. Throws
 *  when a node cannot answer for that block: the caller reads again at the
 *  next pass. */
export async function readBooks(client, pad, block, known, named = []) {
  const at = { blockNumber: block };
  const many = (contracts) => client.multicall({ contracts, allowFailure: false, batchSize: 16_384, ...at });
  const count = Number(await client.readContract({ address: pad, abi: BOOK_VIEWS, functionName: "tokenCount", ...at }));
  const tokens = (known?.tokens ?? []).slice(0, count);
  if (count > tokens.length) {
    const more = await many(Array.from({ length: count - tokens.length }, (_, i) => ({ address: pad, abi: BOOK_VIEWS, functionName: "allTokens", args: [BigInt(tokens.length + i)] })));
    tokens.push(...more.map(low));
  }
  const per = await many(
    tokens.flatMap((t) => [
      { address: pad, abi: BOOK_VIEWS, functionName: "curves", args: [t] },
      { address: pad, abi: BOOK_VIEWS, functionName: "burnPot", args: [t] },
      { address: pad, abi: BOOK_VIEWS, functionName: "liquidityPot", args: [t] },
      { address: pad, abi: BOOK_VIEWS, functionName: "feeRecipient", args: [t] },
    ])
  );
  const assets = {};
  const entry = (asset) => (assets[asset] ??= { balance: 0n, reserves: 0n, pots: 0n, creatorFees: 0n });
  const assetOf = {};
  const coins = {};
  const recipients = new Set([...(known?.recipients ?? []), ...named].map(low));
  tokens.forEach((t, i) => {
    const [curve, burnPot, liquidityPot, recipient] = per.slice(i * 4, i * 4 + 4);
    const asset = low(curve[6]);
    assetOf[t] = asset;
    const e = entry(asset);
    e.reserves += curve[2];
    e.pots += burnPot + liquidityPot;
    coins[t] = (curve[2] + burnPot + liquidityPot).toString();
    recipients.add(low(curve[5]));
    if (low(recipient) !== NATIVE) recipients.add(low(recipient));
  });
  const assetList = Object.keys(assets);
  const who = [...recipients];
  const fees = await many(assetList.flatMap((asset) => who.map((r) => ({ address: pad, abi: BOOK_VIEWS, functionName: "creatorFees", args: [r, asset] }))));
  const feesBy = {};
  assetList.forEach((asset, i) => {
    feesBy[asset] = {};
    for (let j = 0; j < who.length; j++) {
      const owed = fees[i * who.length + j];
      assets[asset].creatorFees += owed;
      if (owed !== 0n) feesBy[asset][who[j]] = owed.toString();
    }
  });
  // what each asset is called, read once and carried from reading to reading
  const names = { ...(known?.names ?? {}) };
  const unnamed = assetList.filter((a) => !names[a] && a !== NATIVE);
  if (unnamed.length) {
    const read = await client.multicall({
      contracts: unnamed.flatMap((asset) => [
        { address: asset, abi: BOOK_VIEWS, functionName: "symbol" },
        { address: asset, abi: BOOK_VIEWS, functionName: "decimals" },
      ]),
      allowFailure: true,
      ...at,
    });
    unnamed.forEach((asset, i) => {
      const [symbol, decimals] = read.slice(i * 2, i * 2 + 2);
      names[asset] = { symbol: symbol.status === "success" ? String(symbol.result).slice(0, 12) : "?", decimals: decimals.status === "success" ? Number(decimals.result) : 18 };
    });
  }
  if (assets[NATIVE]) names[NATIVE] ??= { symbol: "ETH", decimals: 18 };
  const erc20 = assetList.filter((a) => a !== NATIVE);
  const balances = await many(erc20.map((asset) => ({ address: asset, abi: BOOK_VIEWS, functionName: "balanceOf", args: [pad] })));
  erc20.forEach((asset, i) => (assets[asset].balance = balances[i]));
  if (assets[NATIVE]) assets[NATIVE].balance = await client.getBalance({ address: pad, ...at });
  return {
    block: block.toString(),
    tokens,
    recipients: who,
    assetOf,
    coins,
    feesBy,
    names,
    assets: Object.fromEntries(
      Object.entries(assets).map(([asset, e]) => [asset, { balance: e.balance.toString(), reserves: e.reserves.toString(), pots: e.pots.toString(), creatorFees: e.creatorFees.toString() }])
    ),
  };
}

/** what an asset's entry owes without the cashback, and what is left over it */
export const owedOf = (e) => big(e.reserves) + big(e.pots) + big(e.creatorFees);
export const marginOf = (e) => big(e.balance) - owedOf(e);

/** A pad's log as the watch keeps it between two readings: its name and its
 *  arguments, amounts as decimal strings. */
export const flowOf = (l) => ({
  eventName: l.eventName,
  args: Object.fromEntries(Object.entries(l.args ?? {}).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v])),
});

/** The recipients the pad's logs name: whoever claimed creator fees and
 *  whoever a coin's fees were pointed at. Read from the next reading on. */
export function namedIn(flows) {
  const named = new Set();
  for (const l of flows) {
    if (l.eventName === "CreatorFeesClaimed") named.add(low(l.args.creator));
    else if (l.eventName === "FeeRecipientUpdated" && low(l.args.recipient) !== NATIVE) named.add(low(l.args.recipient));
  }
  return [...named];
}

/** What the pad's own events and its own state say left the margin between
 *  two readings, by asset: `flows` are the pad's logs in between, `earlier`
 *  says who was a known recipient then, `later` names each coin's quote
 *  asset, what the pad holds for it and what each recipient is owed now.
 *    - cashback claimed: the one thing the margin pays;
 *    - creator fees claimed by a recipient the earlier reading did not know:
 *      they sat in the margin, and the event does not say in which asset;
 *    - the fees of a recipient known from this reading on (a coin's creator
 *      since, a recipient named since, one whose fees date from before the
 *      watch began): they were in the margin, or came in with the fee that
 *      booked them, and are counted as owed from now;
 *    - a coin migrated in: its reserve and pots are deposited apart from the
 *      call that books them. */
export function explainedBy(flows, earlier, later) {
  const out = {};
  const add = (asset, amount) => (out[asset] = (out[asset] ?? 0n) + amount);
  const knownRecipients = new Set((earlier?.recipients ?? []).map(low));
  const allAssets = Object.keys(later.assets);
  // a coin the later reading does not know is counted against every asset: an alarm less, never one missed
  const assetsOf = (token) => (later.assetOf[low(token)] ? [later.assetOf[low(token)]] : allAssets);
  for (const l of flows) {
    const a = l.args ?? {};
    if (l.eventName === "CashbackClaimed") {
      for (const x of assetsOf(a.token)) add(x, big(a.amount));
    } else if (l.eventName === "CreatorFeesClaimed") {
      if (!knownRecipients.has(low(a.creator))) for (const x of allAssets) add(x, big(a.amount));
    } else if (l.eventName === "TokenMigrated") {
      // what the pad holds for it now (it does not trade until its holders are delivered)
      const held = big(later.coins[low(a.token)]);
      const real = big(a.realQuote);
      for (const x of assetsOf(a.token)) add(x, held > real ? held : real);
    }
  }
  for (const [asset, by] of Object.entries(later.feesBy ?? {})) {
    for (const [recipient, owed] of Object.entries(by)) if (!knownRecipients.has(low(recipient))) add(asset, big(owed));
  }
  return out;
}

/** Compare two readings of a pad. For each asset of the later one:
 *  `short` when it holds less than reserves, pots and creator fees; `leak`
 *  when its margin fell by more than `explained` says plus `tolerance` (in
 *  the asset's smallest unit). `earlier` may be missing (a first reading):
 *  only `short` can be told then. */
export function judgeBooks(earlier, later, explained = {}, tolerance = 0n) {
  const found = [];
  for (const [asset, e] of Object.entries(later.assets)) {
    const margin = marginOf(e);
    const base = { asset, balance: big(e.balance), owed: owedOf(e), reserves: big(e.reserves), pots: big(e.pots), creatorFees: big(e.creatorFees), margin };
    if (margin < 0n) found.push({ kind: "short", ...base, missing: -margin });
    const was = earlier?.assets?.[asset];
    if (!was) continue;
    const before = marginOf(was);
    const claimed = explained[asset] ?? 0n;
    const lost = before - margin - claimed;
    if (lost > tolerance) found.push({ kind: "leak", ...base, before, claimed, lost, from: BigInt(earlier.block) + 1n, to: BigInt(later.block) });
  }
  return found;
}
