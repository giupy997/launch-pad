// node --test ops/solvency.test.mjs   (web/'s `npm test` runs it too)
import { test } from "node:test";
import assert from "node:assert/strict";
import { explainedBy, flowOf, judgeBooks, marginOf, namedIn, owedOf, readBooks } from "./solvency.mjs";

const QUOTE = "0xcb17c9db87b595717c857a08468793f5bab6445f";
const NATIVE = "0x0000000000000000000000000000000000000000";
const PAD = "0x23231924281B34Bb28F10D854DB8D2DcBd7F78c5";
const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const [COIN_A, COIN_B, COIN_ETH, ALICE, BOB, CAROL, DAVE] = [1, 2, 3, 11, 12, 13, 14].map(addr);

/** a reading with one asset, figures in the asset's smallest unit */
const reading = (block, { balance, reserves, pots = 0n, creatorFees = 0n }, more = {}) => ({
  block: String(block),
  tokens: [COIN_A, COIN_B],
  recipients: [ALICE, BOB],
  assetOf: { [COIN_A]: QUOTE, [COIN_B]: QUOTE },
  coins: { [COIN_A]: "0", [COIN_B]: "0" },
  feesBy: { [QUOTE]: {} },
  names: { [QUOTE]: { symbol: "cbLTC", decimals: 8 } },
  assets: { [QUOTE]: { balance: String(balance), reserves: String(reserves), pots: String(pots), creatorFees: String(creatorFees) } },
  ...more,
});
const claim = (token, amount) => ({ eventName: "CashbackClaimed", args: { token, holder: DAVE, amount: String(amount) } });

test("what a pad owes without the cashback, and the margin over it", () => {
  const e = reading(1, { balance: 240_88177017n, reserves: 213_78627196n, pots: 1_46890581n, creatorFees: 77589412n }).assets[QUOTE];
  assert.equal(owedOf(e), 216_03107189n);
  assert.equal(marginOf(e), 24_85069828n);
});

test("a margin that holds or grows is nothing to tell", () => {
  const a = reading(100, { balance: 1_000n, reserves: 700n, pots: 50n, creatorFees: 50n });
  assert.deepEqual(judgeBooks(a, reading(200, { balance: 1_000n, reserves: 700n, pots: 50n, creatorFees: 50n })), []);
  // a buy: the quote comes in and is booked to the reserve, the pots and the creator; the holders' share stays in the margin
  assert.deepEqual(judgeBooks(a, reading(200, { balance: 1_500n, reserves: 1_150n, pots: 60n, creatorFees: 70n })), []);
  // a creator's claim, a graduation: the asset and the entry leave together
  assert.deepEqual(judgeBooks(a, reading(200, { balance: 250n, reserves: 0n, pots: 50n, creatorFees: 0n })), []);
  assert.deepEqual(judgeBooks(null, a), [], "a first reading has nothing to be compared with");
});

test("a margin that falls by the cashback claimed is paid cashback, and by more is a leak", () => {
  const a = reading(100, { balance: 1_000n, reserves: 700n, pots: 50n, creatorFees: 50n }); // margin 200
  const b = reading(200, { balance: 880n, reserves: 700n, pots: 50n, creatorFees: 50n }); // margin 80
  assert.deepEqual(judgeBooks(a, b, { [QUOTE]: 120n }), []);
  assert.deepEqual(judgeBooks(a, b, { [QUOTE]: 150n }), [], "claims over what fell: fees came in meanwhile");
  const [leak] = judgeBooks(a, b, { [QUOTE]: 100n });
  assert.equal(leak.kind, "leak");
  assert.equal(leak.lost, 20n);
  assert.equal(leak.before, 200n);
  assert.equal(leak.margin, 80n);
  assert.equal(leak.claimed, 100n);
  assert.equal(leak.from, 101n);
  assert.equal(leak.to, 200n);
  assert.equal(judgeBooks(a, b, {}).at(0).lost, 120n, "no claim at all");
  assert.deepEqual(judgeBooks(a, b, { [QUOTE]: 100n }, 20n), [], "inside the tolerance");
  assert.equal(judgeBooks(a, b, { [QUOTE]: 100n }, 19n).length, 1);
});

test("quote that left with nothing booked, and a debt booked with no quote, both show", () => {
  const a = reading(100, { balance: 1_000n, reserves: 700n, pots: 50n, creatorFees: 50n });
  // drained: the balance fell, the books did not
  assert.equal(judgeBooks(a, reading(200, { balance: 400n, reserves: 700n, pots: 50n, creatorFees: 50n })).find((f) => f.kind === "leak").lost, 600n);
  // a reserve credited that nobody paid in
  assert.equal(judgeBooks(a, reading(200, { balance: 1_000n, reserves: 850n, pots: 50n, creatorFees: 50n })).find((f) => f.kind === "leak").lost, 150n);
});

test("a pad that holds less than reserves, pots and creator fees is short, first reading or not", () => {
  const b = reading(200, { balance: 700n, reserves: 700n, pots: 50n, creatorFees: 50n });
  const [short] = judgeBooks(null, b);
  assert.equal(short.kind, "short");
  assert.equal(short.missing, 100n);
  assert.equal(short.owed, 800n);
  const both = judgeBooks(reading(100, { balance: 1_000n, reserves: 700n, pots: 50n, creatorFees: 50n }), b);
  assert.deepEqual(both.map((f) => f.kind).sort(), ["leak", "short"]);
});

test("the claims are counted in the asset of their coin", () => {
  const later = reading(200, { balance: 0n, reserves: 0n }, {
    tokens: [COIN_A, COIN_ETH],
    assetOf: { [COIN_A]: QUOTE, [COIN_ETH]: NATIVE },
    coins: { [COIN_A]: "0", [COIN_ETH]: "0" },
    assets: { [QUOTE]: { balance: "0", reserves: "0", pots: "0", creatorFees: "0" }, [NATIVE]: { balance: "0", reserves: "0", pots: "0", creatorFees: "0" } },
    feesBy: { [QUOTE]: {}, [NATIVE]: {} },
  });
  const earlier = { recipients: [ALICE, BOB] };
  const out = explainedBy([claim(COIN_A, 30n), claim(COIN_A.toUpperCase().replace("0X", "0x"), 5n), claim(COIN_ETH, 7n)], earlier, later);
  assert.deepEqual(out, { [QUOTE]: 35n, [NATIVE]: 7n });
  // a coin the reading does not know: against every asset, an alarm less and never one missed
  assert.deepEqual(explainedBy([claim(addr(99), 4n)], earlier, later), { [QUOTE]: 4n, [NATIVE]: 4n });
});

test("creator fees explain a fall only where the last reading could not have counted them", () => {
  const earlier = reading(100, { balance: 1_000n, reserves: 700n });
  const later = reading(200, { balance: 1_000n, reserves: 700n }, { recipients: [ALICE, BOB, CAROL], feesBy: { [QUOTE]: { [ALICE]: "40", [CAROL]: "25" } } });
  const claimed = (creator, amount) => ({ eventName: "CreatorFeesClaimed", args: { creator, amount: String(amount) } });
  // Alice was read last time: her claim took the asset and her entry together
  assert.deepEqual(explainedBy([claimed(ALICE, 60n)], earlier, reading(200, { balance: 1n, reserves: 1n })), {});
  // Dave was not: what he claimed sat in the margin
  assert.deepEqual(explainedBy([claimed(DAVE, 60n)], earlier, reading(200, { balance: 1n, reserves: 1n })), { [QUOTE]: 60n });
  // Carol is read from now on: her fees move from the margin to what is owed
  assert.deepEqual(explainedBy([], earlier, later), { [QUOTE]: 25n });
  assert.deepEqual(namedIn([claimed(DAVE, 1n), { eventName: "FeeRecipientUpdated", args: { token: COIN_A, recipient: CAROL } }, { eventName: "FeeRecipientUpdated", args: { token: COIN_A, recipient: NATIVE } }, claim(COIN_A, 1n)]), [DAVE, CAROL]);
});

test("a coin migrated in is explained by what the pad holds for it", () => {
  // its quote was deposited first and sat in the margin; the call that books it came in the next pass
  const earlier = reading(100, { balance: 1_520n, reserves: 700n });
  const later = reading(200, { balance: 1_520n, reserves: 1_200n, pots: 20n }, { coins: { [COIN_A]: "700", [COIN_B]: "520" } });
  const migrated = { eventName: "TokenMigrated", args: { token: COIN_B, creator: ALICE, virtualQuote: "1", realQuote: "500", sold: "1" } };
  assert.deepEqual(explainedBy([migrated], earlier, later), { [QUOTE]: 520n }, "its reserve and its pots");
  assert.deepEqual(judgeBooks(earlier, later, explainedBy([migrated], earlier, later)), []);
  assert.equal(judgeBooks(earlier, later, {}).at(0).lost, 520n, "without the event it would read as a leak");
});

test("a log is kept as its name and its arguments in decimal", () => {
  assert.deepEqual(flowOf({ eventName: "CashbackClaimed", args: { token: COIN_A, holder: DAVE, amount: 12345678901234567890n }, blockNumber: 5n, address: PAD }), {
    eventName: "CashbackClaimed",
    args: { token: COIN_A, holder: DAVE, amount: "12345678901234567890" },
  });
});

/** a chain of one pad, answering what readBooks asks */
function fakeClient(chain) {
  const calls = [];
  const answer = ({ address, functionName, args = [] }) => {
    calls.push(functionName);
    const a = args.map((x) => (typeof x === "string" ? x.toLowerCase() : x));
    switch (functionName) {
      case "tokenCount":
        return BigInt(chain.tokens.length);
      case "allTokens":
        return chain.tokens[Number(a[0])].address.toUpperCase().replace("0X", "0x");
      case "curves": {
        const t = chain.tokens.find((x) => x.address === a[0]);
        return [1n, 1n, t.realEth, 0n, false, t.creator, t.asset];
      }
      case "burnPot":
        return chain.tokens.find((x) => x.address === a[0]).burnPot ?? 0n;
      case "liquidityPot":
        return chain.tokens.find((x) => x.address === a[0]).liquidityPot ?? 0n;
      case "feeRecipient":
        return chain.tokens.find((x) => x.address === a[0]).recipient ?? NATIVE;
      case "creatorFees":
        return chain.fees[`${a[0]}:${a[1]}`] ?? 0n;
      case "balanceOf":
        return chain.balances[address.toLowerCase()];
      case "symbol":
        return "cbLTC";
      case "decimals":
        return 8;
      default:
        throw new Error(`unexpected ${functionName}`);
    }
  };
  return {
    calls,
    blocks: [],
    readContract(q) {
      this.blocks.push(q.blockNumber);
      return Promise.resolve(answer(q));
    },
    multicall(q) {
      this.blocks.push(q.blockNumber);
      return Promise.resolve(q.contracts.map((c) => (q.allowFailure ? { status: "success", result: answer(c) } : answer(c))));
    },
    getBalance(q) {
      this.blocks.push(q.blockNumber);
      return Promise.resolve(chain.balances[NATIVE]);
    },
  };
}

test("the books are read whole at one block, each asset its own", async () => {
  const chain = {
    tokens: [
      { address: COIN_A, realEth: 700n, burnPot: 30n, liquidityPot: 20n, creator: ALICE, asset: QUOTE },
      { address: COIN_B, realEth: 0n, burnPot: 5n, creator: ALICE, recipient: BOB, asset: QUOTE },
      { address: COIN_ETH, realEth: 9_000n, creator: CAROL, asset: NATIVE },
    ],
    fees: { [`${ALICE}:${QUOTE}`]: 40n, [`${BOB}:${QUOTE}`]: 10n, [`${CAROL}:${NATIVE}`]: 100n, [`${DAVE}:${QUOTE}`]: 3n },
    balances: { [QUOTE]: 1_000n, [NATIVE]: 9_500n },
  };
  const client = fakeClient(chain);
  const books = await readBooks(client, PAD, 777n, null);
  assert.equal(books.block, "777");
  assert.deepEqual(books.tokens, [COIN_A, COIN_B, COIN_ETH]);
  assert.deepEqual(books.recipients.sort(), [ALICE, BOB, CAROL].sort());
  assert.deepEqual(books.assets[QUOTE], { balance: "1000", reserves: "700", pots: "55", creatorFees: "50" });
  assert.deepEqual(books.assets[NATIVE], { balance: "9500", reserves: "9000", pots: "0", creatorFees: "100" });
  assert.equal(marginOf(books.assets[QUOTE]), 195n);
  assert.deepEqual(books.assetOf, { [COIN_A]: QUOTE, [COIN_B]: QUOTE, [COIN_ETH]: NATIVE });
  assert.deepEqual(books.coins, { [COIN_A]: "750", [COIN_B]: "5", [COIN_ETH]: "9000" });
  assert.deepEqual(books.feesBy[QUOTE], { [ALICE]: "40", [BOB]: "10" });
  assert.deepEqual(books.names, { [QUOTE]: { symbol: "cbLTC", decimals: 8 }, [NATIVE]: { symbol: "ETH", decimals: 18 } });
  assert.ok(client.blocks.every((b) => b === 777n), "every call at the one block");

  // the next reading: the coins are not listed again, a recipient the logs named is read, the names are carried
  const next = fakeClient(chain);
  const again = await readBooks(next, PAD, 900n, books, [DAVE]);
  assert.equal(next.calls.filter((c) => c === "allTokens").length, 0);
  assert.equal(next.calls.filter((c) => c === "symbol").length, 0);
  assert.equal(again.assets[QUOTE].creatorFees, "53");
  assert.equal(again.feesBy[QUOTE][DAVE], "3");
  // what Dave was owed was in the margin until he was read: explained, not a leak
  assert.deepEqual(judgeBooks(books, again, explainedBy([], books, again)), []);
  assert.equal(judgeBooks(books, again, {}).at(0).lost, 3n);
});
