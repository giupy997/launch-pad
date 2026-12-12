#!/usr/bin/env node
// The watch: one process on the VPS that tells the owner, on Telegram, of
// anything that could move the launchpad's money or change who controls it,
// and that the site still points at the right contracts.
//
// What it reads, once a minute, from Base:
//   - the timelocks (v12 and v11): every operation scheduled, executed or
//     cancelled, decoded to the function it calls (a migrateOut, a
//     setTreasury, a grantRole…), with the time it becomes executable; every
//     role granted or revoked; a change of the delay. An operation nobody
//     knows of is the one way the pad's cbLTC can leave: the 24-hour delay is
//     worth exactly as much as the chance of seeing it in time.
//   - the pads (v12 and v11): the owner-only events as a second signal
//     (treasury, fee, migrator, quote, operator, freeze, migrateOut, pool
//     registered, ownership), which only land when such an operation runs;
//   - the pads' books (ops/solvency.mjs): what each holds of its quote asset
//     against its curves' reserves, its pots and its creators' fees, at the
//     block the pass read to. What is left over covers the holders' cashback,
//     and nothing but a cashback claim takes from it: a margin that falls by
//     more than the claims in the pass's logs is quote that left the pad with
//     no reason, said at once; a pad that holds less than reserves, pots and
//     creator fees is said at once and every hour while it lasts.
// And, every ten minutes, the site: /api/health answers, the homepage's
// scripts still carry the pad's address (a deploy that swapped it would be
// the classic frontend hack), and a new deploy is reported when the
// scripts change. Once a day a heartbeat says it is alive, with what is
// pending. An operation that becomes executable is reported once more.
//
//   cd ~/launch-pad && node ops/watch.mjs                 # the service (ops/deploy/notus-watch.service)
//   node ops/watch.mjs --dry --once                       # one pass, printed, nothing sent
//
// Environment (ops/deploy/watch.env.example): TG_BOT_TOKEN and TG_CHAT_ID
// (Telegram; required unless --dry), NOTUS_WATCH_RPC (Base nodes, comma-
// separated, a keyed one first; the public nodes below are always kept after
// them, so a key that dies does not blind the watch), NOTUS_WATCH_TIMELOCKS / NOTUS_WATCH_PADS
// ("0xaddr=label,…", default the Base v12 and v11 stacks),
// NOTUS_WATCH_SITE (default https://notus-pad.fun; empty skips the site),
// NOTUS_WATCH_SITE_PAD (the address the site must carry), NOTUS_WATCH_STATE
// (the state file, default ops/state/watch.json), NOTUS_WATCH_EVERY (seconds,
// 60), NOTUS_WATCH_SITE_EVERY (600), NOTUS_WATCH_CHUNK (blocks a call, 1500;
// 9000 on a keyed node), NOTUS_WATCH_FROM (the block the first run starts
// from; default the v11 timelock's deploy block, summarised in one message),
// NOTUS_WATCH_HEARTBEAT_HOUR (UTC hour of the daily heartbeat, 8),
// NOTUS_WATCH_BOOKS (off: the pads' books are not read),
// NOTUS_WATCH_BOOKS_TOLERANCE (the fall of a margin not worth a message, in
// the asset's smallest unit, 100).
// No key, no wallet: it only reads. Needs web/'s node_modules (viem).
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  createPublicClient,
  http,
  fallback,
  parseAbi,
  decodeFunctionData,
  getAddress,
  isAddress,
  keccak256,
  stringToHex,
  formatUnits,
  parseEventLogs,
  toEventSelector,
} from "../web/node_modules/viem/_esm/index.js";
import { base } from "../web/node_modules/viem/_esm/chains/index.js";
import { FLOW_EVENTS, explainedBy, flowOf, judgeBooks, marginOf, namedIn, owedOf, readBooks } from "./solvency.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const argv = new Set(process.argv.slice(2));
const DRY = argv.has("--dry");
const ONCE = argv.has("--once");

// ---------------------------------------------------------------- settings

const env = (name, fallbackValue) => (process.env[name] === undefined || process.env[name] === "" ? fallbackValue : process.env[name]);
const list = (raw) =>
  raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [addr, ...label] = s.split("=");
      if (!isAddress(addr)) throw new Error(`not an address: ${addr}`);
      return { address: getAddress(addr), label: label.join("=") || addr };
    });

// The public nodes are the last resort behind whatever NOTUS_WATCH_RPC names:
// on 2026-11-01 the keyed node refused every call (its account was out of
// credit until the next day) and the one public node after it answered 429
// to an hour of retries, and the watch read nothing for an hour with two
// working public nodes left out of its list.
const PUBLIC_RPCS = ["https://mainnet.base.org", "https://base-rpc.publicnode.com", "https://base.drpc.org"];
const RPCS = [
  ...new Set([
    ...env("NOTUS_WATCH_RPC", "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    ...PUBLIC_RPCS,
  ]),
];
const TIMELOCKS = list(env("NOTUS_WATCH_TIMELOCKS", "0xe28f446D3a1DB105F8F9b34A65474E1F6d256f76=timelock v12,0xeDCe189855E9298C3f5b937fE9Ffe8D5261B9EB2=timelock v11"));
const PADS = list(env("NOTUS_WATCH_PADS", "0x23231924281B34Bb28F10D854DB8D2DcBd7F78c5=Launchpad v12,0xEfbB4ebdf5130cC4fC45899EeBA727fa2F55b5f4=Launchpad v11"));
// names for the addresses that show up in operations, so a message reads "treasury", not a hash
const NAMES = new Map(
  list(
    env(
      "NOTUS_WATCH_NAMES",
      "0x6f3303c520dE1a74a664c3EB3045cfb0380d40B3=UniV2Migrator v3,0xaB950946E55Fbe4685F293924fA83529b5fDfEf1=UniV2Migrator v4,0x60070f76f885616D675305624497ed0797303434=UniV2Migrator v5,0x0F413C63Cfeb342Bcd1ae176DE896b530e02B2a2=migration module v12,0x15045E01b6A38f40695EEa0BB31aE0342f7Ee810=zap v12,0x24622320D93Da2d9c626EE469ad0C2c48a1ED7F7=treasury,0x707f56C25e5d8cc12d08A3bf73f54dBeD0CD9A02=dev wallet,0xcb17C9Db87B595717C857a08468793f5bAb6445F=cbLTC,0x8fB7f1D18F4b2ECC79da94aBF51f95B93E07d218=UniV2Migrator v2,0x934A82649b4ca538ff47d9090536837B7092d8F4=Safe 2/3 (notus)"
    )
  ).map((n) => [n.address.toLowerCase(), n.label])
);
for (const t of TIMELOCKS) NAMES.set(t.address.toLowerCase(), t.label);
for (const p of PADS) NAMES.set(p.address.toLowerCase(), p.label);
// set to "" (NOTUS_WATCH_SITE=) the site is not watched
const SITE = (process.env.NOTUS_WATCH_SITE ?? "https://notus-pad.fun").replace(/\/$/, "");
const SITE_PAD = env("NOTUS_WATCH_SITE_PAD", "0x23231924281B34Bb28F10D854DB8D2DcBd7F78c5").toLowerCase();
const STATE_FILE = path.resolve(ROOT, env("NOTUS_WATCH_STATE", "ops/state/watch.json"));
const EVERY_MS = Number(env("NOTUS_WATCH_EVERY", "60")) * 1000;
const SITE_EVERY_MS = Number(env("NOTUS_WATCH_SITE_EVERY", "600")) * 1000;
const CHUNK = BigInt(env("NOTUS_WATCH_CHUNK", "1500"));
const FIRST_BLOCK = BigInt(env("NOTUS_WATCH_FROM", "52180589")); // the v11 timelock's deploy block
const HEARTBEAT_HOUR = Number(env("NOTUS_WATCH_HEARTBEAT_HOUR", "8"));
const BOOKS = env("NOTUS_WATCH_BOOKS", "on") !== "off";
const BOOKS_TOLERANCE = BigInt(env("NOTUS_WATCH_BOOKS_TOLERANCE", "100"));
const FLOWS_MAX = 20_000; // a pad's logs kept between two readings of its books; past that the next reading starts afresh
const SHORT_EVERY_MS = 3_600_000; // a pad that holds less than it owes is said again every hour
const LAG = 30n; // blocks left to settle before they are read; a node behind the first by more is passed over for that range (readLogs)
const TG_MAX = 3_900; // Telegram takes 4,096 characters a message; a longer one is refused and would wedge the queue
const FAILS_TO_TELL = 5; // chain passes failed in a row (minutes) before the owner hears of it
const EXPLORER = env("NOTUS_WATCH_EXPLORER", "https://basescan.org");
const TG_TOKEN = process.env.TG_BOT_TOKEN ?? "";
const TG_CHAT = process.env.TG_CHAT_ID ?? "";
if (!DRY && (!TG_TOKEN || !TG_CHAT)) {
  console.error("TG_BOT_TOKEN and TG_CHAT_ID are not set (ops/deploy/watch.env.example); --dry prints instead of sending");
  process.exit(1);
}

// ---------------------------------------------------------------- the chain

const client = createPublicClient({
  chain: base,
  transport: fallback(
    RPCS.map((url) => http(url, { timeout: 15_000, retryCount: 1 })),
    { rank: false }
  ),
});

const TIMELOCK_EVENTS = parseAbi([
  "event CallScheduled(bytes32 indexed id, uint256 indexed index, address target, uint256 value, bytes data, bytes32 predecessor, uint256 delay)",
  "event CallExecuted(bytes32 indexed id, uint256 indexed index, address target, uint256 value, bytes data)",
  "event Cancelled(bytes32 indexed id)",
  "event MinDelayChange(uint256 oldDuration, uint256 newDuration)",
  "event RoleGranted(bytes32 indexed role, address indexed account, address indexed sender)",
  "event RoleRevoked(bytes32 indexed role, address indexed account, address indexed sender)",
]);
const PAD_EVENTS = parseAbi([
  "event OwnershipTransferred(address indexed previousOwner, address indexed newOwner)",
  "event TreasuryUpdated(address treasury)",
  "event FeeUpdated(uint256 feeBps)",
  "event MigratorUpdated(address migrator)",
  "event QuoteAssetUpdated(address indexed asset, uint256 virtualReserve)",
  "event MigrationOperatorUpdated(address operator)",
  "event FreezeAnnounced(uint256 freezeBlock)",
  "event FreezeCancelled()",
  "event MigratedOut(address indexed token, address indexed to, uint256 quoteAmount, uint256 tokensBurned)",
  "event MigrationClosed()",
  "event MigrationRootSet(bytes32 root, uint256 freezeHeight)",
  "event PoolRegistered(address indexed token, address indexed pool)",
]);
// what a scheduled operation may call: the pads' owner functions (v11 and v12, the
// migration module's included) and the timelock's own administration
const CALLS = parseAbi([
  "function setFeeBps(uint256 newFeeBps)",
  "function setTreasury(address newTreasury)",
  "function setMigrator(address newMigrator)",
  "function setQuoteAsset(address asset, uint256 virtualReserve)",
  "function setQuoteAssets(address[] assets, uint256[] virtualReserves)",
  "function setFeeSplit(uint256 newCreatorBps, uint256 newCashbackBps)",
  "function registerTaxedPool(address token, address pool)",
  "function setMigrationOperator(address operator)",
  "function setMigrationRoot(bytes32 root, uint256 freezeHeight)",
  // a migration in, when the owner runs it through the timelock: the v12 module on Base, and the
  // one after it (every coin and every holder proven against the root: SECURITY.md, H-01)
  "function migrateToken((string name, string symbol, (string logoURI, string website, string twitter, string telegram, string livestream, string description) meta, address creator, address feeRecipient, (uint16 buyTaxBps, uint16 sellTaxBps, uint16 creatorBps, uint16 holdersBps, uint16 burnBps, uint16 liquidityBps, uint16 platformBps) fees, address quoteAsset, uint256 quoteAmount, uint256 virtualQuote, uint256 sold, uint256 burned, uint256 poolToken, uint256 burnPot, uint256 liquidityPot) coin, address[] holders, uint256[] balances)",
  "function migrateToken((string name, string symbol, (string logoURI, string website, string twitter, string telegram, string livestream, string description) meta, address creator, address feeRecipient, (uint16 buyTaxBps, uint16 sellTaxBps, uint16 creatorBps, uint16 holdersBps, uint16 burnBps, uint16 liquidityBps, uint16 platformBps) fees, address quoteAsset, uint256 quoteAmount, uint256 virtualQuote, uint256 sold, uint256 burned, uint256 poolToken, uint256 burnPot, uint256 liquidityPot) coin, bytes32[] coinProof, (address[] holders, uint256[] balances, bytes32[][] proofs) first)",
  "function migrateBalances(address token, address[] holders, uint256[] balances)",
  "function migrateBalances(address token, (address[] holders, uint256[] balances, bytes32[][] proofs) batch)",
  "function closeMigration()",
  "function announceFreeze(uint256 atBlock)",
  "function cancelFreeze()",
  "function migrateOut(address token, address to)",
  "function transferOwnership(address newOwner)",
  "function renounceOwnership()",
  "function grantRole(bytes32 role, address account)",
  "function revokeRole(bytes32 role, address account)",
  "function renounceRole(bytes32 role, address callerConfirmation)",
  "function updateDelay(uint256 newDelay)",
]);
// the calls that move money or control: a siren, not a note
const SIREN = new Set([
  "migrateOut",
  "setTreasury",
  "setMigrator",
  "setMigrationOperator",
  "announceFreeze",
  "transferOwnership",
  "renounceOwnership",
  "grantRole",
  "revokeRole",
  "renounceRole",
  "updateDelay",
  "setMigrationRoot",
]);
const ROLES = new Map(
  ["PROPOSER_ROLE", "EXECUTOR_ROLE", "CANCELLER_ROLE"].map((r) => [keccak256(stringToHex(r)), r.replace("_ROLE", "")])
);
ROLES.set("0x0000000000000000000000000000000000000000000000000000000000000000", "ADMIN");

// ---------------------------------------------------------------- helpers

const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const who = (a) => {
  const addr = isAddress(a) ? getAddress(a) : String(a);
  const l = NAMES.get(addr.toLowerCase());
  return l ? `${l} (${short(addr)})` : short(addr);
};
const calls = (p) => (p.calls.length === 1 ? p.calls[0] : p.calls.map((c) => `• ${c}`).join("\n"));
/** The functions an operation calls, by name, the siren ones first: the one line that
 *  must survive whatever the arguments add up to. */
const callNames = (p) => {
  const names = p.fns ?? [];
  const siren = names.filter((f) => SIREN.has(f));
  const rest = names.filter((f) => !SIREN.has(f));
  return [...new Set([...siren, ...rest])].join(", ");
};
const CALL_MAX = 400; // characters a call's rendering may take in a message
const whenUtc = (ts) => new Date(Number(ts) * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
const hours = (secs) => (Number(secs) / 3600).toFixed(Number(secs) % 3600 === 0 ? 0 : 1);
const txLink = (hash) => `${EXPLORER}/tx/${hash}`;
const log = (...a) => console.log(new Date().toISOString(), ...a);

/** A scheduled call, in words: "Launchpad v12 → setTreasury(treasury (0x2462…D7F7))". */
function describeCall(target, data, value) {
  let text;
  try {
    const { functionName, args = [] } = decodeFunctionData({ abi: CALLS, data });
    const shown = args.map((x, i) => {
      if (functionName === "grantRole" || functionName === "revokeRole" || functionName === "renounceRole") {
        if (i === 0) return ROLES.get(x) ?? String(x);
      }
      if (typeof x === "string" && isAddress(x)) return who(x);
      if (typeof x === "bigint") return x.toString();
      if (Array.isArray(x)) {
        const items = x.map((y) => (typeof y === "string" && isAddress(y) ? who(y) : String(y)));
        return items.length > 6 ? `[${items.length} voci: ${items.slice(0, 3).join(", ")}, …]` : `[${items.join(", ")}]`;
      }
      return String(x);
    });
    text = `${functionName}(${shown.join(", ")})`;
    return { text: clip(`${who(target)} → ${text}`, CALL_MAX), fn: functionName, siren: SIREN.has(functionName) };
  } catch {
    const sel = data.slice(0, 10);
    return { text: `${who(target)} → chiamata sconosciuta ${sel} (${(data.length - 2) / 2} byte)${value ? `, ${formatUnits(value, 18)} ETH` : ""}`, fn: sel, siren: true };
  }
}

// ---------------------------------------------------------------- telegram

const outbox = []; // mirrored into the state file, so a restart sends what was not yet sent
/** A string from outside (the site's answer, a contract's argument) cut to a line of `n` characters. */
const clip = (x, n = 200) => String(x).replace(/\s+/g, " ").slice(0, n);
/** A message longer than Telegram takes goes in several, cut at line ends and numbered,
 *  never cut from the end: the end of an operation's message is where its id and the way
 *  to cancel it used to be, and a long first call pushed them off (SECURITY.md M-08). */
function pieces(text) {
  if (text.length <= TG_MAX) return [text];
  const out = [];
  let rest = text;
  while (rest.length > TG_MAX - 12) {
    let cut = rest.lastIndexOf("\n", TG_MAX - 12);
    if (cut < TG_MAX / 2) cut = TG_MAX - 12;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, "");
  }
  if (rest) out.push(rest);
  return out.map((t, i) => `(${i + 1}/${out.length}) ${t}`);
}
async function send(text) {
  for (const piece of pieces(text)) {
    log("message:", piece.replace(/\n/g, " | "));
    if (DRY) continue;
    outbox.push(piece);
  }
  if (!DRY) await flush();
}
let flushing = false;
async function flush() {
  if (flushing) return;
  flushing = true;
  try {
    while (outbox.length) {
      const text = outbox[0];
      const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: TG_CHAT, text, disable_web_page_preview: true }),
        signal: AbortSignal.timeout(15_000),
      }).catch((e) => ({ ok: false, status: 0, json: async () => ({ description: String(e.message ?? e) }) }));
      if (r.ok) {
        outbox.shift();
        continue;
      }
      const body = await r.json().catch(() => ({}));
      if (r.status === 429) {
        const wait = Number(body?.parameters?.retry_after ?? 5);
        log(`telegram: rate limited, ${wait}s`);
        await new Promise((res) => setTimeout(res, wait * 1000));
        continue;
      }
      if (r.status >= 400 && r.status < 500) {
        // refused for what it is (too long, a bad chat): sending it again would refuse again, and
        // every message behind it would wait for ever
        log(`telegram: refused (http ${r.status}: ${body?.description ?? "?"}); dropped: ${text.slice(0, 120).replace(/\n/g, " | ")}`);
        outbox.shift();
        continue;
      }
      log(`telegram: not sent (http ${r.status}: ${body?.description ?? "?"}); kept for the next pass`);
      break;
    }
  } finally {
    flushing = false;
  }
}

// ---------------------------------------------------------------- state

function loadState() {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    return { pending: {}, siteFails: 0, padMissing: 0, chainFails: 0, lastPassAt: null, outbox: [], books: {}, ...s };
  } catch {
    return { lastBlock: null, pending: {}, siteFails: 0, padMissing: 0, chainFails: 0, lastPassAt: null, fingerprint: null, lastHeartbeat: null, outbox: [], books: {} };
  }
}
function saveState(s) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  const tmp = `${STATE_FILE}.tmp`;
  s.outbox = outbox.slice();
  fs.writeFileSync(tmp, JSON.stringify(s, null, 1));
  fs.renameSync(tmp, STATE_FILE);
}

// ---------------------------------------------------------------- the chain pass

let chunk = CHUNK; // blocks per getLogs: halved when a node refuses the range (after a long downtime the first one is wide)
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return "node";
  }
};
/** One JSON-RPC batch to one node: the results in the order asked, or a throw naming the host alone. */
async function rpcBatch(url, calls) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(calls.map((c, i) => ({ jsonrpc: "2.0", id: i + 1, method: c.method, params: c.params }))),
    signal: AbortSignal.timeout(15_000),
  });
  if (!r.ok) throw new Error(`${hostOf(url)}: http ${r.status}`);
  const out = await r.json();
  const list = Array.isArray(out) ? out : [out];
  return calls.map((_, i) => {
    const x = list.find((o) => o?.id === i + 1);
    if (!x) throw new Error(`${hostOf(url)}: no answer to call ${i + 1}`);
    if (x.error) throw new Error(`${hostOf(url)}: ${String(x.error.message ?? x.error).slice(0, 160)}`);
    return x.result;
  });
}
const TIMELOCK_TOPICS = TIMELOCK_EVENTS.map((e) => toEventSelector(e));
const PAD_TOPICS = PAD_EVENTS.map((e) => toEventSelector(e));
const FLOW_TOPICS = FLOW_EVENTS.map((e) => toEventSelector(e));
const hex = (n) => `0x${n.toString(16)}`;
/** Raw logs as viem's client would have given them: decoded, numbers as bigints. */
function decodeLogs(raw, abi) {
  const logs = raw.map((l) => ({
    ...l,
    blockNumber: BigInt(l.blockNumber),
    logIndex: Number(l.logIndex),
    transactionIndex: Number(l.transactionIndex ?? 0),
  }));
  return parseEventLogs({ abi, logs, strict: false });
}
/** Logs of the timelocks and the pads from `from` to `to`, in order, and beside them
 *  (`flows`) the pads' claims and fee recipients, which the books are judged by. A range is read
 *  from one node, in one batch with that node's head, and believed only if the node's
 *  head is at or past the range's end: the nodes behind a fallback lag each other, and
 *  one asked for blocks it does not have yet answers an empty list, not an error, which
 *  read as "no event" would pass a scheduled operation over for good (SECURITY.md M-07).
 *  Every node is tried in turn; a range nobody serves fails the pass, read again next. */
async function readLogs(from, to) {
  const out = [];
  const flows = [];
  for (let a = from; a <= to; a += chunk) {
    const b = a + chunk - 1n < to ? a + chunk - 1n : to;
    const why = [];
    let served = false;
    for (const url of RPCS) {
      let head, tl, pads, moved;
      try {
        [head, tl, pads, moved] = await rpcBatch(url, [
          { method: "eth_blockNumber", params: [] },
          { method: "eth_getLogs", params: [{ address: TIMELOCKS.map((t) => t.address), topics: [TIMELOCK_TOPICS], fromBlock: hex(a), toBlock: hex(b) }] },
          { method: "eth_getLogs", params: [{ address: PADS.map((p) => p.address), topics: [PAD_TOPICS], fromBlock: hex(a), toBlock: hex(b) }] },
          ...(BOOKS ? [{ method: "eth_getLogs", params: [{ address: PADS.map((p) => p.address), topics: [FLOW_TOPICS], fromBlock: hex(a), toBlock: hex(b) }] }] : []),
        ]);
      } catch (e) {
        const msg = String(e.message ?? e);
        why.push(msg);
        // a node refusing the range is told by halving it; a node refusing the caller
        // ("request limit reached", a 429) is not, the next node answers
        if (chunk > 100n && /range|too many|exceed|large|limit/i.test(msg) && !/request limit|rate limit|429/i.test(msg)) {
          chunk /= 2n;
          log(`getLogs refused ${a}–${b} (${msg}): ${chunk} blocks a call from now on`);
        }
        continue;
      }
      if (BigInt(head) < b) {
        why.push(`${hostOf(url)}: behind (its head ${BigInt(head)}, asked to ${b})`);
        log(`${hostOf(url)} is behind (head ${BigInt(head)}, blocks to ${b} asked): the next node`);
        continue;
      }
      out.push(...decodeLogs(tl, TIMELOCK_EVENTS), ...decodeLogs(pads, PAD_EVENTS));
      if (moved) flows.push(...decodeLogs(moved, FLOW_EVENTS));
      served = true;
      break;
    }
    if (!served) throw new Error(`no node served blocks ${a}–${b}: ${why.join("; ")}`);
  }
  out.sort((x, y) => (x.blockNumber === y.blockNumber ? Number(x.logIndex) - Number(y.logIndex) : x.blockNumber < y.blockNumber ? -1 : 1));
  return { logs: out, flows };
}

const blockTimes = new Map();
async function blockTime(n) {
  if (!blockTimes.has(n)) blockTimes.set(n, (await client.getBlock({ blockNumber: n })).timestamp);
  return blockTimes.get(n);
}

/** One log → a message (or null) and a change of the pending map. `quiet`: the
 *  first run's catch-up, which only fills the pending map. */
async function handle(l, pending, quiet) {
  const at = who(l.address);
  const a = l.args;
  switch (l.eventName) {
    // a batch is one operation with several calls: one CallScheduled (and one
    // CallExecuted) per call, the same id, the same transaction; grouped into one message
    case "CallScheduled": {
      const d = describeCall(a.target, a.data, a.value);
      const ts = await blockTime(l.blockNumber);
      const readyAt = Number(ts + a.delay);
      const p = pending[a.id];
      if (p && p.tx === l.transactionHash) {
        p.calls.push(d.text);
        (p.fns ??= []).push(d.fn);
        p.siren ||= d.siren;
      } else pending[a.id] = { calls: [d.text], fns: [d.fn], readyAt, timelock: at, reminded: false, siren: d.siren, tx: l.transactionHash };
      if (quiet) return null;
      return { kind: "scheduled", id: a.id, at, timelock: l.address, calls: [d.text], fns: [d.fn], siren: d.siren, readyAt, delay: a.delay, tx: l.transactionHash };
    }
    case "CallExecuted": {
      const d = describeCall(a.target, a.data, a.value);
      delete pending[a.id];
      if (quiet) return null;
      return { kind: "executed", id: a.id, at, calls: [d.text], fns: [d.fn], siren: d.siren, tx: l.transactionHash };
    }
    case "Cancelled": {
      const p = pending[a.id];
      delete pending[a.id];
      if (quiet) return null;
      return `🛑 ${at}: operazione ANNULLATA\n${p ? calls(p) : `id ${a.id}`}\n${txLink(l.transactionHash)}`;
    }
    case "MinDelayChange":
      return quiet ? null : `🚨 ${at}: il ritardo passa da ${hours(a.oldDuration)} h a ${hours(a.newDuration)} h\n${txLink(l.transactionHash)}`;
    case "RoleGranted":
      return quiet ? null : `🚨 ${at}: ruolo ${ROLES.get(a.role) ?? a.role} CONCESSO a ${who(a.account)} (da ${who(a.sender)})\n${txLink(l.transactionHash)}`;
    case "RoleRevoked":
      return quiet ? null : `🚨 ${at}: ruolo ${ROLES.get(a.role) ?? a.role} REVOCATO a ${who(a.account)} (da ${who(a.sender)})\n${txLink(l.transactionHash)}`;
    // the pads: a second signal of what the timelock (or an operator) did
    case "OwnershipTransferred":
      return quiet ? null : `🚨 ${at}: PROPRIETARIO cambiato: ${who(a.previousOwner)} → ${who(a.newOwner)}\n${txLink(l.transactionHash)}`;
    case "TreasuryUpdated":
      return quiet ? null : `🚨 ${at}: treasury ora ${who(a.treasury)}\n${txLink(l.transactionHash)}`;
    case "MigratorUpdated":
      return quiet ? null : `🚨 ${at}: migrator ora ${who(a.migrator)}\n${txLink(l.transactionHash)}`;
    case "MigrationOperatorUpdated":
      return quiet ? null : `🚨 ${at}: operatore di migrazione ora ${who(a.operator)}\n${txLink(l.transactionHash)}`;
    case "FreezeAnnounced":
      return quiet ? null : `🚨 ${at}: FREEZE annunciato al blocco ${a.freezeBlock}\n${txLink(l.transactionHash)}`;
    case "FreezeCancelled":
      return quiet ? null : `🛑 ${at}: freeze annullato\n${txLink(l.transactionHash)}`;
    case "MigratedOut":
      return quiet
        ? null
        : `🚨 ${at}: MIGRATE OUT di ${short(a.token)}: ${formatUnits(a.quoteAmount, 8)} cbLTC a ${who(a.to)}, ${formatUnits(a.tokensBurned, 18)} coin bruciati\n${txLink(l.transactionHash)}`;
    case "MigrationClosed":
      return quiet ? null : `ℹ️ ${at}: migrazione chiusa\n${txLink(l.transactionHash)}`;
    case "MigrationRootSet":
      return quiet ? null : `⚠️ ${at}: root di migrazione impostata (freeze ${a.freezeHeight})\n${txLink(l.transactionHash)}`;
    case "FeeUpdated":
      return quiet ? null : `⚠️ ${at}: fee del launchpad ora ${Number(a.feeBps) / 100}%\n${txLink(l.transactionHash)}`;
    case "QuoteAssetUpdated":
      return quiet ? null : `⚠️ ${at}: quote ${who(a.asset)} riserva virtuale ${a.virtualReserve}\n${txLink(l.transactionHash)}`;
    case "PoolRegistered":
      return quiet ? null : `⚠️ ${at}: pool ${short(a.pool)} registrato per ${short(a.token)}\n${txLink(l.transactionHash)}`;
    default:
      return null;
  }
}

/** A grouped operation, in words: what it calls and how to cancel it first, the calls
 *  with their arguments last, so that a long argument hides nothing that matters. */
function render(g) {
  const n = g.calls.length > 1 ? ` (${g.calls.length} chiamate: ${callNames(g)})` : ` (${callNames(g)})`;
  if (g.kind === "scheduled")
    return (
      `${g.siren ? "🚨" : "⚠️"} ${g.at}: OPERAZIONE PROGRAMMATA${n}\n` +
      `eseguibile da ${whenUtc(g.readyAt)} (tra ${hours(g.delay)} h)\nid ${g.id}\n${txLink(g.tx)}` +
      (g.siren ? `\nSe non sei stato tu: annullala prima di quell'ora dalla Safe (Transaction Builder → custom data):\nto ${g.timelock}\nvalue 0\ndata 0xc4d252f5${g.id.slice(2)}\n(sul VPS: bash script/ops/timelock.sh safe-calldata cancel ${g.id})` : "") +
      `\n${calls(g)}`
    );
  return `${g.siren ? "🚨" : "✅"} ${g.at}: operazione ESEGUITA${n}\n${txLink(g.tx)}\n${calls(g)}`;
}

async function chainPass(state) {
  const head = (await client.getBlockNumber()) - LAG;
  const first = state.lastBlock === null;
  const from = first ? FIRST_BLOCK : BigInt(state.lastBlock) + 1n;
  if (from <= head) await readPass(state, from, head, first);
  state.lastPassAt = new Date().toISOString();
  // an operation that became executable (by the chain's clock): said once more, so the
  // owner's own work is not forgotten and somebody else's is not missed
  const now = Number(await blockTime(head));
  for (const [id, p] of Object.entries(state.pending)) {
    if (!p.reminded && p.readyAt <= now) {
      p.reminded = true;
      await send(`⏰ ${p.timelock}: l'operazione è ora ESEGUIBILE da chiunque (${callNames(p)})\nid ${id}\n${calls(p)}`);
    }
  }
}

async function readPass(state, from, head, first) {
  const { logs, flows } = await readLogs(from, head);
  const messages = [];
  const groups = new Map();
  // the pending map is worked on a copy: a pass that fails halfway leaves the state as it
  // was, and the next pass reads the same logs into a clean map (no call counted twice)
  const pending = structuredClone(state.pending);
  for (const l of logs) {
    const m = await handle(l, pending, first);
    if (!m) continue;
    const order = { block: l.blockNumber, tx: l.transactionHash, index: Number(l.logIndex) };
    if (typeof m === "string") {
      messages.push({ text: m, ...order, group: false });
      continue;
    }
    const key = `${m.kind}:${m.id}:${m.tx}`;
    const g = groups.get(key);
    if (g) {
      g.calls.push(...m.calls);
      g.fns.push(...m.fns);
      g.siren ||= m.siren;
    } else {
      groups.set(key, m);
      messages.push({ key, ...order, group: true });
    }
  }
  // within one transaction the operation comes first, then what it did
  messages.sort((x, y) =>
    x.block !== y.block ? (x.block < y.block ? -1 : 1) : x.tx !== y.tx ? x.index - y.index : x.group !== y.group ? (x.group ? -1 : 1) : x.index - y.index
  );
  state.pending = pending;
  state.lastBlock = head.toString();
  // the pads' claims go to the books with the block they were read to: kept, like the block,
  // whatever happens next, so none is counted twice and none is lost to a reading that fails
  keepFlows(state, flows);
  if (first) {
    const pend = Object.values(state.pending);
    await send(
      `👁 Notus watch avviato. Letti i blocchi ${from}–${head} di Base: ${logs.length} eventi di governance in tutto.\n` +
        `Guardo: ${TIMELOCKS.map((t) => t.label).join(", ")}; ${PADS.map((p) => p.label).join(", ")}${SITE ? `; il sito ${SITE}` : ""}.\n` +
        (pend.length ? `Operazioni in attesa: ${pend.length}\n${pend.map((p) => `• ${p.calls.join(" + ")} (eseguibile da ${whenUtc(p.readyAt)})`).join("\n")}` : "Nessuna operazione in attesa sui timelock.")
    );
  } else {
    for (const m of messages) await send(m.text ?? render(groups.get(m.key)));
  }
  if (BOOKS) await booksPass(state, head);
}

// ---------------------------------------------------------------- the pads' books

const amount = (v, name) => `${formatUnits(v, name?.decimals ?? 18)} ${name?.symbol ?? "?"}`;

/** The pads' claims of a pass, kept by pad until its books are read again. A pad with no
 *  reading yet keeps none: its first reading is where its count begins. */
function keepFlows(state, flows) {
  for (const l of flows) {
    const book = state.books[l.address.toLowerCase()];
    if (!book?.reading) continue;
    book.flows.push(flowOf(l));
  }
}

/** Each pad's books at `block`, against its last reading and the claims kept since
 *  (ops/solvency.mjs). A pad a node cannot answer for at that block keeps its last
 *  reading and its claims, and is read again at the next pass: a reading missed is a
 *  longer interval, never a gap. Never throws: the governance pass does not depend on it. */
async function booksPass(state, block) {
  for (const pad of PADS) {
    const key = pad.address.toLowerCase();
    const book = (state.books[key] ??= { reading: null, flows: [], shortToldAt: 0, lost: {} });
    try {
      if (book.flows.length > FLOWS_MAX) {
        log(`books: ${pad.label}: ${book.flows.length} claims kept since block ${book.reading?.block}, more than a reading is judged by: starting afresh`);
        book.reading = null;
        book.flows = [];
      }
      const earlier = book.reading;
      const later = await readBooks(client, pad.address, block, earlier, namedIn(book.flows));
      const found = judgeBooks(earlier, later, earlier ? explainedBy(book.flows, earlier, later) : {}, BOOKS_TOLERANCE);
      book.reading = later;
      book.flows = [];
      if (!earlier) {
        for (const [asset, e] of Object.entries(later.assets)) {
          log(`books: ${pad.label}: first reading at block ${block}: holds ${amount(BigInt(e.balance), later.names[asset])}, owes ${amount(owedOf(e), later.names[asset])} to curves, pots and creators, margin ${amount(marginOf(e), later.names[asset])}`);
        }
      }
      let short = false;
      for (const f of found) {
        const name = later.names[f.asset];
        const moves = f.asset === "0x0000000000000000000000000000000000000000" ? `${EXPLORER}/address/${pad.address}` : `${EXPLORER}/token/${f.asset}?a=${pad.address}`;
        const owes = `ne deve ${amount(f.owed, name)} tra curve (${amount(f.reserves, name)}), pot (${amount(f.pots, name)}) e fee dei creator (${amount(f.creatorFees, name)})`;
        if (f.kind === "leak") {
          book.lost[f.asset] = (BigInt(book.lost[f.asset] ?? 0) + f.lost).toString();
          await send(
            `🚨 ${pad.label}: ${amount(f.lost, name)} sono usciti dai conti del pad senza un evento che li spieghi (blocchi ${f.from}–${f.to}).\n` +
              `Il pad ha ${amount(f.balance, name)} e ${owes}. Il margine che copre il cashback è sceso da ${amount(f.before, name)} a ${amount(f.margin, name)}, con ${amount(f.claimed, name)} spiegati dagli eventi nel frattempo.\n` +
              `Movimenti del pad: ${moves}`
          );
        } else {
          short = true;
          if (Date.now() - (book.shortToldAt ?? 0) >= SHORT_EVERY_MS) {
            book.shortToldAt = Date.now();
            await send(
              `🚨 ${pad.label}: il pad ha meno ${name?.symbol ?? "quote"} di quanto deve. Ha ${amount(f.balance, name)} e ${owes}, senza contare il cashback: mancano ${amount(f.missing, name)} (blocco ${block}).\n` +
                `Movimenti del pad: ${moves}`
            );
          }
        }
      }
      if (!short && book.shortToldAt) {
        book.shortToldAt = 0;
        await send(`✅ ${pad.label}: il pad copre di nuovo curve, pot e fee dei creator (blocco ${block}).`);
      }
    } catch (e) {
      log(`books: ${pad.label} not read at block ${block}: ${clip(e.shortMessage ?? e.message ?? e, 160)}`);
    }
  }
}

// ---------------------------------------------------------------- the site pass

async function fetchText(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { "user-agent": "notus-watch" } });
  const text = await r.text();
  return { status: r.status, text };
}

async function sitePass(state) {
  if (!SITE) return;
  const problems = [];
  let healthNote = "";
  try {
    const { status, text } = await fetchText(`${SITE}/api/health`);
    let j = null;
    try {
      j = JSON.parse(text);
    } catch {}
    // the site's own words, cut short: a page somebody else controls must not shape the message
    if (status !== 200 || !j?.ok) problems.push(`/api/health risponde ${status}${Array.isArray(j?.failing) && j.failing.length ? `, guasti: ${clip(j.failing.join(", "))}` : ""}`);
    // a chain whose pace is no longer the configured one: the site stays up and shows wrong times
    const drifted = Array.isArray(j?.failing) ? j.failing.filter((n) => typeof n === "string" && n.startsWith("pace:")) : [];
    if (drifted.length) problems.push(`il tempo di blocco è cambiato (${clip(drifted.map((n) => `${n.slice(5)}: ${j.checks?.[n]?.note ?? "?"}`).join("; "), 160)}): aggiornare blockSeconds`);
    healthNote = j?.status !== undefined ? clip(j.status, 80) : `http ${status}`;
  } catch (e) {
    problems.push(`/api/health non risponde (${clip(e.message ?? e, 120)})`);
  }
  let padFound = false;
  let fingerprint = null;
  try {
    const { status, text } = await fetchText(`${SITE}/`);
    if (status !== 200) problems.push(`la home risponde ${status}`);
    const scripts = [...text.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]).filter((s) => s.startsWith("/_next/static/"));
    fingerprint = createHash("sha256").update(scripts.slice().sort().join("\n")).digest("hex").slice(0, 16);
    padFound = text.toLowerCase().includes(SITE_PAD);
    for (const src of scripts.slice(0, 40)) {
      if (padFound) break;
      const { text: js } = await fetchText(`${SITE}${src}`);
      if (js.toLowerCase().includes(SITE_PAD)) padFound = true;
    }
    if (!padFound) {
      // the config may sit in a chunk the home does not load: the Create page carries it for sure
      const { text: create } = await fetchText(`${SITE}/create`);
      const more = [...create.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]).filter((s) => s.startsWith("/_next/static/") && !scripts.includes(s));
      padFound = create.toLowerCase().includes(SITE_PAD);
      for (const src of more.slice(0, 40)) {
        if (padFound) break;
        const { text: js } = await fetchText(`${SITE}${src}`);
        if (js.toLowerCase().includes(SITE_PAD)) padFound = true;
      }
    }
  } catch (e) {
    problems.push(`la home non risponde (${e.message ?? e})`);
  }

  // a new deploy: the set of scripts changed
  if (fingerprint && state.fingerprint && fingerprint !== state.fingerprint) {
    await send(`📦 Il sito è cambiato (nuovo deploy): ${fingerprint}. Se non hai pubblicato tu, controlla Netlify e GitHub adesso.`);
  }
  if (fingerprint) state.fingerprint = fingerprint;

  // the pad's address, missing twice in a row: the one thing a hostile deploy would change
  if (fingerprint && !padFound) {
    state.padMissing += 1;
    if (state.padMissing === 2) await send(`🚨 IL SITO NON CONTIENE PIÙ L'INDIRIZZO DEL PAD ${short(SITE_PAD)}: un deploy può aver cambiato i contratti a cui manda i soldi. Blocca i deploy su Netlify e controlla GitHub.`);
  } else if (fingerprint) {
    if (state.padMissing >= 2) await send(`✅ Il sito contiene di nuovo l'indirizzo del pad ${short(SITE_PAD)}.`);
    state.padMissing = 0;
  }

  // health, failing twice in a row (a single hiccup of a public node is not news)
  if (problems.length) {
    state.siteFails += 1;
    if (state.siteFails === 2) await send(`⚠️ Sito: ${problems.join("; ")}`);
  } else {
    if (state.siteFails >= 2) await send(`✅ Sito di nuovo a posto (${healthNote}).`);
    state.siteFails = 0;
  }
  state.siteNote = problems.length ? problems.join("; ") : `ok (${healthNote})`;
  log(`site: ${state.siteNote}; pad ${padFound ? "found" : "MISSING"}; deploy ${fingerprint ?? "?"}`);
}

// ---------------------------------------------------------------- heartbeat

/** The pads' books as last read, a line a pad and asset, for the daily heartbeat. */
function booksLines(state) {
  const lines = [];
  for (const pad of PADS) {
    const book = state.books[pad.address.toLowerCase()];
    if (!book?.reading) continue;
    for (const [asset, e] of Object.entries(book.reading.assets)) {
      const name = book.reading.names[asset];
      const lost = BigInt(book.lost?.[asset] ?? 0);
      lines.push(
        `Conti ${pad.label} (blocco ${book.reading.block}): ha ${amount(BigInt(e.balance), name)}, ne deve ${amount(owedOf(e), name)} a curve, pot e creator; margine per il cashback ${amount(marginOf(e), name)}` +
          (lost ? `; ${amount(lost, name)} usciti senza spiegazione da quando guardo` : "") +
          "."
      );
    }
  }
  return lines.length ? `\n${lines.join("\n")}` : "";
}

async function heartbeat(state) {
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  if (now.getUTCHours() !== HEARTBEAT_HOUR || state.lastHeartbeat === day) return;
  state.lastHeartbeat = day;
  const pend = Object.values(state.pending);
  await send(
    `✅ Notus watch vivo. Base al blocco ${state.lastBlock}${state.lastPassAt ? ` (ultima lettura riuscita ${whenUtc(Date.parse(state.lastPassAt) / 1000)})` : ""}${state.chainFails ? `; ${state.chainFails} letture fallite di seguito` : ""}.\n` +
      (pend.length ? `Operazioni in attesa sui timelock: ${pend.length}\n${pend.map((p) => `• ${p.calls.join(" + ")} (eseguibile da ${whenUtc(p.readyAt)})`).join("\n")}` : "Nessuna operazione in attesa sui timelock.") +
      (SITE ? `\nSito: ${state.siteNote ?? "non ancora controllato"}${state.fingerprint ? `, deploy ${state.fingerprint}` : ""}.` : "") +
      booksLines(state)
  );
}

// ---------------------------------------------------------------- main

const state = loadState();
outbox.push(...(state.outbox ?? [])); // what the last run did not manage to send
let lastSite = 0;
let stopping = false;
process.on("SIGTERM", () => (stopping = true));
process.on("SIGINT", () => (stopping = true));
log(`watch: ${TIMELOCKS.length} timelock, ${PADS.length} pad, site ${SITE || "(off)"}, rpc ${RPCS.map((u) => new URL(u).host).join(", ")}${DRY ? ", dry" : ""}`);
for (;;) {
  try {
    await chainPass(state);
    if (state.chainFails >= FAILS_TO_TELL) await send(`✅ Lettura di Base ripresa dopo ${state.chainFails} tentativi falliti: al blocco ${state.lastBlock}.`);
    state.chainFails = 0;
  } catch (e) {
    log("chain pass failed:", e.shortMessage ?? e.message ?? e);
    state.chainFails += 1;
    // a watch that cannot read the chain sees no operation: said once, when it has lasted minutes, not every minute
    if (state.chainFails === FAILS_TO_TELL || state.chainFails % 60 === 0) {
      await send(
        `⚠️ Il watch non legge Base da ${state.chainFails} minuti (ultimo blocco letto ${state.lastBlock ?? "nessuno"}${state.lastPassAt ? `, alle ${whenUtc(Date.parse(state.lastPassAt) / 1000)}` : ""}): ${clip(e.shortMessage ?? e.message ?? e, 160)}`
      );
    }
  }
  if (Date.now() - lastSite >= SITE_EVERY_MS) {
    lastSite = Date.now();
    try {
      await sitePass(state);
    } catch (e) {
      log("site pass failed:", e.message ?? e);
    }
  }
  try {
    await heartbeat(state);
  } catch (e) {
    log("heartbeat failed:", e.message ?? e);
  }
  saveState(state);
  await flush();
  if (ONCE || stopping) break;
  await new Promise((res) => setTimeout(res, EVERY_MS));
}
