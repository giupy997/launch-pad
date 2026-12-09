import type { PersistedClient } from "@tanstack/react-query-persist-client";

/** What the browser keeps of the query cache between visits, and how much.
 *
 *  The whole cache was kept once, rewritten up to once a second. That held
 *  while the lists were small. On 2026-12-09 Liteforge's pad had 1,496 coins,
 *  each with its logo inline in its metadata, and the kept cache measured
 *  9.8 MB: at Chrome's limit for a site's localStorage and past Safari's,
 *  where every write failed, dropped a query and was tried again. Serialising
 *  it is work on the page's one thread, a few tens of milliseconds on a desk
 *  and several times that on a phone, and it was done again each second the
 *  list refreshed.
 *
 *  So the kept cache has a budget, in characters, that fits every browser's
 *  storage with room to spare. A coin's page and the other single reads come
 *  first, the latest read first, up to a third of it. A list is kept a group at a time, whole (its
 *  slots, names, curves and metadata), the list of the chain the page is on
 *  first (the other's may have been read later, ahead of a switch) and in it
 *  the newest coins first: a return visit shows the first screens at once and
 *  reads the rest, as a first visit reads all of it. */
export const PERSIST_BUDGET = 1_500_000;

/** A list query says which group of which chain's list it holds and which of the
 *  four reads it is (lib/hooks.ts, useTokens): the query's `meta`, which the cache
 *  carries into storage and back. */
export type ListMeta = { chain: number; group: number; kind: 0 | 1 | 2 | 3 };
export const listMeta = (chain: number, group: number, kind: ListMeta["kind"]): { list: ListMeta } => ({ list: { chain, group, kind } });

type Kept = PersistedClient["clientState"]["queries"][number];
const listOf = (q: Kept): ListMeta | undefined => {
  const l = (q.meta as { list?: Partial<ListMeta> } | undefined)?.list;
  return l && typeof l.chain === "number" && typeof l.group === "number" ? (l as ListMeta) : undefined;
};

/** the chain a read was made on, from wagmi's query key (a read's own, or its first contract's) */
const chainOf = (q: Kept): number | undefined => {
  const params = (q.queryKey as readonly unknown[])[1] as { chainId?: unknown; contracts?: readonly { chainId?: unknown }[] } | undefined;
  const id = params?.chainId ?? params?.contracts?.[0]?.chainId;
  return typeof id === "number" ? id : undefined;
};
/** the part of the budget the reads that are not a list may take */
const SINGLES_SHARE = 1 / 3;

/** The persisted client as the text storage holds, cut to `budget` characters
 *  of queries. `serialize` is wagmi's (it carries the bigints); each query is
 *  serialised once, which is also how it is measured. */
export function packClient(
  client: PersistedClient,
  serialize: (value: unknown) => string,
  budget: number = PERSIST_BUDGET,
  /** the chain the page is on: its list before another's, whichever was read last */
  appChain?: number
): string {
  const queries = client.clientState.queries;
  // the units the budget is spent on: a query by itself, or a list's group with its reads together
  type Unit = { pieces: string[]; size: number; list?: ListMeta; chain?: number; at: number };
  const units: Unit[] = [];
  const groups = new Map<string, Unit>();
  const lastRead = new Map<number, number>(); // a chain's list: when any of it was last read
  for (const q of queries) {
    const piece = serialize(q);
    const at = q.state.dataUpdatedAt ?? 0;
    const list = listOf(q);
    if (!list) {
      units.push({ pieces: [piece], size: piece.length, chain: chainOf(q), at });
      continue;
    }
    lastRead.set(list.chain, Math.max(lastRead.get(list.chain) ?? 0, at));
    const key = `${list.chain}:${list.group}`;
    const unit = groups.get(key);
    if (unit) {
      unit.pieces.push(piece);
      unit.size += piece.length;
    } else {
      const made: Unit = { pieces: [piece], size: piece.length, list, chain: list.chain, at };
      groups.set(key, made);
      units.push(made);
    }
  }
  // the page's own chain first; then a single read by how lately it was read, a list by its newest coins
  const mine = (u: Unit) => (u.chain === appChain ? 0 : 1);
  const singles = units.filter((u) => !u.list).sort((a, b) => mine(a) - mine(b) || b.at - a.at);
  const lists = units
    .filter((u) => u.list)
    .sort((a, b) => mine(a) - mine(b) || (lastRead.get(b.chain!) ?? 0) - (lastRead.get(a.chain!) ?? 0) || a.chain! - b.chain! || b.list!.group - a.list!.group);
  const kept: string[] = [];
  // the first unit that does not fit ends its turn: what is kept has no holes
  const take = (from: Unit[], room: number): number => {
    let spent = 0;
    for (const u of from) {
      if (spent + u.size > room) break;
      spent += u.size;
      kept.push(...u.pieces);
    }
    return spent;
  };
  // The single reads are not all small together: Liteforge's explore reads the pool of every
  // graduated coin, 700 kB of them on 2026-12-09, and they would crowd a list out. A share
  // of the budget is theirs, the rest (and what they leave) is the lists'.
  const spent = take(singles, Math.floor(budget * SINGLES_SHARE));
  take(lists, budget - spent);
  return `{"buster":${JSON.stringify(client.buster)},"timestamp":${JSON.stringify(client.timestamp)},"clientState":{"mutations":${serialize(client.clientState.mutations)},"queries":[${kept.join(",")}]}}`;
}
