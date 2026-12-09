// What the browser keeps of the query cache, cut to a budget.
//   node --test --experimental-strip-types web/lib/persist.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { PersistedClient } from "@tanstack/react-query-persist-client";
import { listMeta, packClient } from "./persist.ts";

// wagmi's serializer in small: bigints carried as tagged objects
const serialize = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? { __type: "bigint", value: x.toString() } : x));
const deserialize = (s: string) => JSON.parse(s, (_, x) => (x && x.__type === "bigint" ? BigInt(x.value) : x));

type Q = PersistedClient["clientState"]["queries"][number];
const query = (name: string, data: unknown, at: number, meta?: Record<string, unknown>): Q =>
  ({ queryKey: [name], queryHash: name, state: { data, dataUpdatedAt: at, status: "success" }, ...(meta ? { meta } : {}) }) as unknown as Q;
const client = (queries: Q[]): PersistedClient => ({ buster: "3", timestamp: 1_765_000_000_000, clientState: { mutations: [], queries } });
const names = (text: string) => (deserialize(text) as PersistedClient).clientState.queries.map((q) => q.queryHash);

test("within the budget everything is kept, and reads back as it was", () => {
  // given latest first, which is the order they are kept in
  const c = client([query("pool", { reserve: 12345678901234567890n, token0: "0xabc" }, 20), query("count", 95n, 10)]);
  const back = deserialize(packClient(c, serialize, 10_000)) as PersistedClient;
  assert.deepEqual(back, deserialize(serialize(c)));
  assert.equal((back.clientState.queries[0].state.data as { reserve: bigint }).reserve, 12345678901234567890n);
  assert.equal(back.clientState.queries[1].state.data, 95n);
});

test("a list is cut a whole group at a time, newest coins first, after the small reads", () => {
  const blob = "x".repeat(1_000);
  const group = (chain: number, g: number, at: number) => [
    query(`${chain}.slots.${g}`, blob, at, listMeta(chain, g, 0)),
    query(`${chain}.statics.${g}`, blob, at, listMeta(chain, g, 1)),
    query(`${chain}.curves.${g}`, blob, at, listMeta(chain, g, 2)),
    query(`${chain}.meta.${g}`, blob, at, listMeta(chain, g, 3)),
  ];
  // ten groups of about 4.6 kB each, given oldest first, and one small read
  const c = client([...Array.from({ length: 10 }, (_, g) => group(4441, g, 100)).flat(), query("coin page", "small", 50)]);
  const kept = names(packClient(c, serialize, 15_000));
  assert.equal(kept[0], "coin page");
  // three whole groups fit, the newest: 9, 8, 7
  assert.deepEqual(kept.slice(1).map((n) => n.split(".")[2]), ["9", "9", "9", "9", "8", "8", "8", "8", "7", "7", "7", "7"]);
});

test("of two lists the one read last is kept first", () => {
  const blob = "y".repeat(2_000);
  const c = client([
    query("4441.slots.49", blob, 100, listMeta(4441, 49, 0)),
    query("4441.slots.48", blob, 100, listMeta(4441, 48, 0)),
    query("8453.slots.3", blob, 900, listMeta(8453, 3, 0)),
    query("8453.slots.2", blob, 100, listMeta(8453, 2, 0)),
  ]);
  assert.deepEqual(names(packClient(c, serialize, 7_000)), ["8453.slots.3", "8453.slots.2", "4441.slots.49"]);
  // unless the page is on the other chain: Base's was read ahead, later, and comes after
  assert.deepEqual(names(packClient(c, serialize, 7_000, 4441)), ["4441.slots.49", "4441.slots.48", "8453.slots.3"]);
});

test("the single reads take a third of the budget at most, the page's chain first", () => {
  const blob = "s".repeat(900);
  const single = (name: string, chain: number, at: number): Q =>
    ({ queryKey: ["readContract", { chainId: chain }], queryHash: name, state: { data: blob, dataUpdatedAt: at, status: "success" } }) as unknown as Q;
  const c = client([
    single("litvm.pool.1", 4441, 300),
    single("litvm.pool.2", 4441, 200),
    single("base.pool", 8453, 100),
    query("8453.slots.3", blob, 50, listMeta(8453, 3, 0)),
    query("8453.slots.2", blob, 50, listMeta(8453, 2, 0)),
  ]);
  // 6.6 kB: two of the three single reads fit a third of it (Base's first, on Base), and both groups after them
  assert.deepEqual(names(packClient(c, serialize, 6_600, 8453)), ["base.pool", "litvm.pool.1", "8453.slots.3", "8453.slots.2"]);
});

test("a budget nothing fits in keeps nothing, and is still a client", () => {
  const back = deserialize(packClient(client([query("big", "z".repeat(5_000), 1)]), serialize, 100)) as PersistedClient;
  assert.deepEqual(back.clientState.queries, []);
  assert.equal(back.buster, "3");
});
