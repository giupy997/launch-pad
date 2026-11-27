// Notus points — the service, as one long-running process for a server.
//
// For every chain it is configured for: every few seconds, read the pad's
// new logs, keep them, recompute the season's ledger; meanwhile answer the
// leaderboard, a wallet's points and an invite's acceptance over HTTP, for
// the website to read through its /api/points route (Netlify:
// POINTS_URL=https://<host>/points). Read-only but for the referral
// bindings, which the invitee's own signature authorises. No key here.
//
//   node points/service.ts
//
// Environment: PORT (default 8789), NOTUS_POINTS_CHAINS (comma-separated keys
// of web/lib/points/chains.ts, default "liteforge"), NOTUS_POINTS_DATA (a
// directory, default points/data), NOTUS_POINTS_EVERY (seconds between
// passes, default 10). Besides the season, the leaderboard and a wallet, it
// answers one coin's trades and holders (/:chain/coin/0x…/trades, …/holders)
// for the site's own routes: on a chain whose public node is too slow for a
// function to read a coin's history (Liteforge: 4 blocks a second, 2 seconds
// per 9,000-block eth_getLogs), the service has the history already, read
// without a time budget.
//
// The logic lives in web/lib/points/, so it resolves viem from the site's
// node_modules and the site reuses the same rules and the same referral
// message.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { POINTS_CHAINS } from "../web/lib/points/chains.ts";
import { ChainIndexer, nodeHost } from "../web/lib/points/indexer.ts";
import { Nodes } from "../web/lib/points/scan.ts";
import { Store } from "../web/lib/points/store.ts";

const PORT = Number(process.env.PORT ?? 8789);
const EVERY = Math.max(3, Number(process.env.NOTUS_POINTS_EVERY ?? 10)) * 1000;
const DATA = process.env.NOTUS_POINTS_DATA ?? join(process.cwd(), "points", "data");
const KEYS = (process.env.NOTUS_POINTS_CHAINS ?? "liteforge")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const stamp = () => new Date().toISOString().slice(11, 19);
const log = (line: string) => console.log(`[${stamp()}] ${line}`);

const chainOf = (key: string) => POINTS_CHAINS[key];
const indexers = new Map<string, ChainIndexer>();
for (const key of KEYS) {
  const chain = POINTS_CHAINS[key];
  if (!chain) {
    console.error(`unknown chain "${key}" (known: ${Object.keys(POINTS_CHAINS).join(", ")})`);
    process.exit(1);
  }
  const store = new Store(join(DATA, key));
  // the chunk a refusal taught is kept with the chain's data, so a restart starts there: when
  // the node is still the one that taught it. Liteforge moved to another on 2026-11-10 and
  // the service went on in ranges of 500 blocks learned from the old one, eight requests a
  // pass to a node that takes twenty-five seconds a request whatever the range.
  const meta = store.readMeta();
  const learned = meta?.chunkFrom === nodeHost(chain.rpcs[0]) ? meta.chunk : undefined;
  const nodes = new Nodes(chain.rpcs, learned !== undefined && learned < chain.chunk ? learned : chain.chunk, {
    onChunk: (size) => log(`${key}: nodes take ${size} blocks per getLogs`),
  });
  const ix = new ChainIndexer(chain, nodes, store);
  indexers.set(key, ix);
  log(`${key}: ${ix.trades.length} trades, ${ix.coins.size} coins, ${ix.referrals.size} invites on disk · indexed to ${ix.last} · season ${chain.season ? chain.season.number : "none"}`);
}

let busy = false;
let stopping = false;

async function tick() {
  if (busy || stopping) return;
  busy = true;
  try {
    for (const [key, ix] of indexers) {
      if (stopping) break;
      try {
        const r = await ix.pass();
        if (r) log(`${key}: blocks ${r.from}…${r.to}, ${r.events} events · ${ix.trades.length} trades · ${ix.totals.size} wallets scored`);
      } catch (e) {
        log(`${key}: pass failed: ${(e as Error).message.split("\n")[0]}`);
      }
    }
  } finally {
    busy = false;
  }
}

// --------------------------------------------------------------- HTTP
const CACHE_GET = "public, max-age=30, s-maxage=30, stale-while-revalidate=120";
const json = (res: ServerResponse, status: number, body: unknown, cache = false, head = false) => {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(text),
    "cache-control": cache && status === 200 ? CACHE_GET : "no-store",
    "access-control-allow-origin": "*",
  });
  res.end(head ? undefined : text);
};

// POSTs are rare and cheap to abuse: a handful per minute per client address, and a few per
// invitee address (one binding per wallet is all a wallet ever needs)
const posts = new Map<string, number[]>();
function allowPost(key: string, limit: number): boolean {
  const now = Date.now();
  const recent = (posts.get(key) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= limit) return false;
  recent.push(now);
  posts.set(key, recent);
  return true;
}
// the map forgets keys quiet for a minute: it grows with the clients seen, not for ever
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of posts) if (!v.some((t) => now - t < 60_000)) posts.delete(k);
}, 60_000).unref();
// The site's route forwards the visitor's address in its own header, under a secret the two
// share (POINTS_TOKEN here and in the site's environment): Caddy sets x-forwarded-for to the
// address that connects to it, the site's function in that case, so without the secret every
// visitor of the site would count as one client. Unset, the connecting address is the client.
const POINTS_TOKEN = process.env.POINTS_TOKEN ?? "";
function clientIp(req: IncomingMessage): string {
  const one = (h: string | string[] | undefined) => (Array.isArray(h) ? h[0] : h)?.split(",")[0]?.trim();
  if (POINTS_TOKEN && one(req.headers["x-points-token"]) === POINTS_TOKEN) {
    const forwarded = one(req.headers["x-points-client"]);
    if (forwarded) return `site:${forwarded}`;
  }
  return one(req.headers["x-forwarded-for"]) ?? req.socket.remoteAddress ?? "?";
}
function readBody(req: IncomingMessage, limit = 4_096): Promise<string | null> {
  return new Promise((resolve) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        resolve(null);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => resolve(null));
  });
}

const ROUTE = /^\/([a-z0-9-]+)\/(season|leaderboard|referral|trades|sprint|wallet\/(0x[0-9a-fA-F]{40})|coin\/(0x[0-9a-fA-F]{40})\/(trades|holders)|sprint\/(0x[0-9a-fA-F]{40}))\/?$/;

// one request: a throw anywhere in here is answered 500 and logged, never left to
// take the process down (an unhandled rejection exits Node)
const server = createServer((req, res) => {
  handle(req, res).catch((e) => {
    log(`request failed: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    if (!res.headersSent) json(res, 500, { error: "internal error" });
    else res.end();
  });
});
process.on("unhandledRejection", (e) => log(`unhandled rejection: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`));

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname;
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "content-type",
    });
    res.end();
    return;
  }
  if (path === "/health" || path === "/") {
    const chains: Record<string, unknown> = {};
    let ok = true;
    for (const [key, ix] of indexers) {
      const age = ix.updatedAt ? Math.floor(Date.now() / 1000) - ix.updatedAt : null;
      const fresh = ix.passes > 0 && ix.lastError === null;
      ok &&= fresh;
      chains[key] = {
        last: ix.last.toString(),
        head: ix.head.toString(),
        ageSeconds: age,
        trades: ix.trades.length,
        wallets: ix.totals.size,
        referrals: ix.referrals.size,
        transfersLast: ix.transfersLast.toString(),
        transfersError: ix.transfersError,
        // the Sprint's pool swaps, where the chain has a sprint: the block read up to, and why not further
        ...(chainOf(key)?.sprint ? { swapsLast: ix.swapsLast.toString(), swapsError: ix.swapsError, pools: ix.pools.size } : {}),
        lastError: ix.lastError,
      };
    }
    json(res, ok ? 200 : 503, { ok, chains, stopping });
    return;
  }
  const m = path.match(ROUTE);
  if (!m) {
    json(res, 404, { error: "not found" });
    return;
  }
  const ix = indexers.get(m[1]);
  if (!ix) {
    json(res, 404, { error: "unknown chain", chains: [...indexers.keys()] });
    return;
  }
  const what = m[2];
  if (what === "referral") {
    if (req.method !== "POST") {
      json(res, 405, { error: "POST an invite acceptance here" });
      return;
    }
    if (!allowPost(`ip:${clientIp(req)}`, 10)) {
      json(res, 429, { error: "too many requests" });
      return;
    }
    const raw = await readBody(req);
    let claim: { invitee?: unknown; inviter?: unknown; signature?: unknown };
    try {
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      // a plain object only: `null`, a number, an array are JSON too and have no fields to read
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
      claim = parsed as typeof claim;
    } catch {
      json(res, 400, { error: "not a JSON object" });
      return;
    }
    if (typeof claim.invitee !== "string" || typeof claim.inviter !== "string" || typeof claim.signature !== "string") {
      json(res, 400, { error: "invitee, inviter and signature are needed" });
      return;
    }
    if (!allowPost(`invitee:${claim.invitee.toLowerCase()}`, 5)) {
      json(res, 429, { error: "too many requests for this wallet" });
      return;
    }
    const r = await ix.bindReferral({ invitee: claim.invitee, inviter: claim.inviter, signature: claim.signature });
    json(res, r.status, r.body);
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    json(res, 405, { error: "method not allowed" });
    return;
  }
  const head = req.method === "HEAD";
  if (what === "trades") {
    // the pad's last day of curve trades, for the explore cards' volumes on a chain whose
    // public node cannot scan a day of logs in time; the day's blocks as the chain made them
    // (searched by their times after each pass: Liteforge's pace follows its traffic), back
    // from the block the service has read up to
    const day = ix.dayBlocks();
    json(res, 200, await ix.padTrades(ix.last > day ? ix.last - day : 0n), true, head);
    return;
  }
  if (what === "season") {
    json(res, 200, ix.season(), true, head);
    return;
  }
  if (what === "leaderboard") {
    const limit = Number(url.searchParams.get("limit") ?? 100);
    json(res, 200, { season: ix.season().season, updatedAt: ix.updatedAt, rows: ix.leaderboard(Number.isFinite(limit) ? limit : 100) }, true, head);
    return;
  }
  if (what === "sprint" || what.startsWith("sprint/")) {
    // the sprint's board (its first hundred; all of it with ?full=1, for the winners' script),
    // or one wallet in it
    const view = what === "sprint" ? ix.sprint(url.searchParams.get("full") === "1") : ix.sprintWallet(m[6]);
    if (!view) json(res, 404, { error: "no sprint on this chain" });
    else json(res, 200, view, true, head);
    return;
  }
  if (what.startsWith("wallet/")) {
    json(res, 200, ix.wallet(m[3]), true, head);
    return;
  }
  if (what.startsWith("coin/")) {
    // a coin the pad never created is answered 404, so the site's route knows to scan nothing
    if (!ix.coins.has(m[4].toLowerCase())) {
      json(res, 404, { error: "not a coin of this launchpad" });
      return;
    }
    json(res, 200, m[5] === "trades" ? await ix.coinTrades(m[4]) : await ix.coinHolders(m[4]), true, head);
    return;
  }
  json(res, 404, { error: "not found" });
}

server.listen(PORT, "127.0.0.1", () => {
  const a = server.address();
  const port = a && typeof a === "object" ? a.port : PORT; // PORT=0: the port the system gave
  log(`points serving ${[...indexers.keys()].join(", ")} on 127.0.0.1:${port} · a pass every ${EVERY / 1000}s · data in ${DATA}`);
});
void tick();
const timer = setInterval(tick, EVERY);

async function stop(sig: string) {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  log(`${sig}: stopping${busy ? ", waiting for the pass in progress" : ""}`);
  const deadline = Date.now() + 60_000;
  while (busy && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2_000).unref();
}
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => void stop(sig));
