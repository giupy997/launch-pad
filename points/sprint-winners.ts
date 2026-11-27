// The Sprint's winners, from the final board and the hash of the draw block.
//
// Reads the board from the points service (every wallet: /:chain/sprint?full=1)
// and the draw block's hash from the chain, then applies the two rules of
// web/lib/points/sprint.ts: the first five of the board win 100, 60, 40, 30
// and 20 dollars; five more are drawn, 50 dollars each, among the wallets that
// hold a ticket and are not among those five. The draw is the hash's alone
// (drawWinners): the ticket holders in the order of their addresses, and for
// each prize keccak256(hash, the prize's number) names one of those still in.
// Anyone with the board and the hash gets the same ten wallets.
//
//   node points/sprint-winners.ts                       # liteforge, the service behind the site
//   node points/sprint-winners.ts --chain liteforge --service https://desk.notus-pad.fun/points
//   node points/sprint-winners.ts --provisional         # before the end: the board as it stands, no draw
//
// It sends nothing. The prizes are paid by hand, in NOTUS on Base, to these
// addresses, at the closing day's price, from the team wallet.
import { POINTS_CHAINS } from "../web/lib/points/chains.ts";
import { SPRINT_RULES, sprintEnd, sprintWinners } from "../web/lib/points/sprint.ts";
import type { SprintView } from "../web/lib/points/types.ts";

const args = process.argv.slice(2);
const flag = (name: string, dflt: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : dflt;
};
const key = flag("chain", "liteforge");
const given = flag("service", "https://desk.notus-pad.fun/points");
const service = given.endsWith("/") ? given.slice(0, -1) : given;
const provisional = args.includes("--provisional");
const chain = POINTS_CHAINS[key];
const sprint = chain?.sprint;
if (!chain || !sprint) {
  console.error(`no sprint configured on "${key}" (web/lib/points/chains.ts)`);
  process.exit(1);
}

const host = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return "node";
  }
};
async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  let last: unknown;
  for (const url of chain.rpcs) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(30_000),
      });
      const body = (await r.json()) as { result?: T; error?: { message?: string } };
      if (body.error) throw new Error(`${host(url)}: ${body.error.message ?? "rpc error"}`);
      return body.result as T;
    } catch (e) {
      last = e instanceof Error && e.message.startsWith(host(url)) ? e : new Error(`${host(url)}: no answer`);
    }
  }
  throw last;
}

const res = await fetch(`${service}/${key}/sprint?full=1`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
if (!res.ok) {
  console.error(`the points service answered ${res.status} for the sprint's board (${host(service)})`);
  process.exit(1);
}
const view = (await res.json()) as SprintView;
const end = sprintEnd(sprint);
// the service and this checkout must speak of the same sprint
if (view.start !== sprint.start.toString() || view.end !== end.toString() || view.drawBlock !== sprint.drawBlock.toString()) {
  console.error(
    `the service's sprint (blocks ${view.start} to ${view.end}, draw ${view.drawBlock}) is not this checkout's (${sprint.start} to ${end}, draw ${sprint.drawBlock})`
  );
  process.exit(1);
}
console.log(`== ${view.name} on ${chain.name}: blocks ${view.start} to ${view.end} · ${view.wallets} wallets · ${view.tickets} tickets`);
console.log(`   the board is read up to block ${view.last} (pools ${view.swapsLast})${view.final ? ": final" : ": NOT final yet"}`);
if (!view.final && !provisional) {
  console.error(`   the window is not read whole yet: run again once the service says final (or --provisional for the board as it stands)`);
  process.exit(1);
}

const unit = 10 ** chain.quoteDecimals;
const rows = view.rows.map((r) => ({ ...r, milli: BigInt(Math.round(r.points * 1000)) }));
const line = (r: (typeof rows)[number]) =>
  `${r.wallet}  ${String(r.points).padStart(7)} pts  ${(Number(r.volume) / unit).toFixed(4).padStart(9)} ${chain.quoteSymbol}  ${r.fullDays} full days, ${r.activeDays} active, ${r.coins} coins`;

let seed: `0x${string}` | null = null;
if (view.final) {
  const block = await rpc<{ hash: `0x${string}` } | null>("eth_getBlockByNumber", [`0x${sprint.drawBlock.toString(16)}`, false]);
  if (block?.hash) seed = block.hash;
  else console.log(`   the draw block ${sprint.drawBlock} is not made yet: the first five below are final, the draw waits for it`);
}

const { top, drawn, eligible } = sprintWinners(rows, seed ?? `0x${"00".repeat(32)}`);
console.log(`\n   The first ${SPRINT_RULES.top.length} of the board${view.final ? "" : " (as it stands)"}:`);
top.forEach((r, i) => console.log(`   $${String(SPRINT_RULES.top[i]).padEnd(4)} #${i + 1}  ${line(r)}`));
if (seed) {
  console.log(`\n   The draw: block ${sprint.drawBlock}, hash ${seed}, ${eligible} ticket holders outside the first ${SPRINT_RULES.top.length}:`);
  drawn.forEach((w) => console.log(`   $${String(SPRINT_RULES.drawnPrize).padEnd(4)}     ${line(rows.find((r) => r.wallet === w)!)}`));
  if (drawn.length < SPRINT_RULES.drawn) {
    console.log(`   (${SPRINT_RULES.drawn - drawn.length} of the ${SPRINT_RULES.drawn} drawn prizes have nobody to go to: fewer ticket holders than prizes)`);
  }
  const total = top.reduce((s, _r, i) => s + SPRINT_RULES.top[i], 0) + drawn.length * SPRINT_RULES.drawnPrize;
  console.log(`\n   $${total} in all, in NOTUS on Base at the closing day's price, to the addresses above.`);
} else {
  console.log(`\n   ${eligible} ticket holders outside the first ${SPRINT_RULES.top.length} are in the draw so far.`);
}
