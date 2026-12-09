// When a coin's page may say its holders earn rewards.
//   node --test --experimental-strip-types web/lib/curve.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { paysRewards } from "./curve.ts";

test("on v12 a holders' share pays only where the coin has a tax", () => {
  // Neptune on Base: no tax either way, 40% of it "to holders"
  assert.equal(paysRewards(12, true, { buyTaxBps: 0, sellTaxBps: 0 }), false);
  // Lester: 0.5% each way, half to holders
  assert.equal(paysRewards(12, true, { buyTaxBps: 50, sellTaxBps: 50 }), true);
  assert.equal(paysRewards(12, true, { buyTaxBps: 0, sellTaxBps: 100 }), true);
  // a tax with no holders' share, and a tax not read yet
  assert.equal(paysRewards(12, false, { buyTaxBps: 100, sellTaxBps: 100 }), false);
  assert.equal(paysRewards(12, true, undefined), false);
});

test("on v11 the pad's own fee leaves a pot: a holders' share pays, tax or no tax", () => {
  assert.equal(paysRewards(11, true, { buyTaxBps: 0, sellTaxBps: 0 }), true);
  assert.equal(paysRewards(11, true, undefined), true);
  assert.equal(paysRewards(11, false, { buyTaxBps: 100, sellTaxBps: 0 }), false);
});
