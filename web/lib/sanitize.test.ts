// Creator-supplied URLs are rendered only through these helpers.
//   node --test --experimental-strip-types lib/sanitize.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleOf, logoOrigin, prefixed, safeLink, safeLogo, shortTicker } from "./sanitize.ts";
import { siteLogoId } from "./site.ts";

test("a logo the site stored is served from the current origin, whichever hostname the ledger recorded", () => {
  assert.equal(siteLogoId("https://notuspad.com/i/0123456789abcdef"), "0123456789abcdef");
  assert.equal(siteLogoId("https://www.notus-pad.fun/i/0123456789ABCDEF"), "0123456789abcdef");
  assert.equal(siteLogoId("/i/0123456789abcdef"), "0123456789abcdef");
  assert.equal(siteLogoId("https://example.com/i/0123456789abcdef"), null, "someone else's /i/ path is not ours");
  assert.equal(siteLogoId("https://notuspad.com/i/short"), null);
  assert.equal(siteLogoId("https://notuspad.com/logo.png"), null);
  assert.equal(safeLogo("https://notuspad.com/i/0123456789abcdef"), "/i/0123456789abcdef");
  assert.equal(safeLogo("https://notus-pad.fun/i/0123456789abcdef"), "/i/0123456789abcdef");
});

test("every other logo keeps its rules", () => {
  assert.equal(safeLogo("ipfs://QmX"), "/api/img?u=" + encodeURIComponent("https://ipfs.io/ipfs/QmX"), "ipfs through a gateway, through the proxy");
  assert.equal(safeLogo("https://example.com/a.png"), "/api/img?u=" + encodeURIComponent("https://example.com/a.png"), "another host, through the proxy");
  assert.equal(safeLogo("http://example.com/a.png"), "/api/img?u=" + encodeURIComponent("https://example.com/a.png"), "http upgraded");
  assert.equal(logoOrigin("ipfs://QmX"), "https://ipfs.io/ipfs/QmX");
  assert.equal(logoOrigin("https://example.com/a.png"), "https://example.com/a.png");
  assert.equal(logoOrigin("javascript:alert(1)"), null);
  assert.equal(safeLogo("data:image/png;base64,AAAA"), "data:image/png;base64,AAAA");
  assert.equal(safeLogo("javascript:alert(1)"), null);
  assert.equal(safeLogo(""), null);
  assert.equal(safeLink("notus-pad.fun/about"), "https://notus-pad.fun/about");
  assert.equal(safeLink("javascript:alert(1)"), null);
});

test("a social link is stored as a full URL and shown back as its handle", () => {
  assert.equal(prefixed("litecoinmascot", "x.com"), "https://x.com/litecoinmascot");
  assert.equal(prefixed(" @litecoinmascot ", "x.com"), "https://x.com/litecoinmascot");
  assert.equal(prefixed("https://twitter.com/litecoinmascot", "x.com"), "https://twitter.com/litecoinmascot");
  assert.equal(prefixed("   ", "t.me"), "");
  assert.equal(handleOf("https://x.com/litecoinmascot", "x.com"), "litecoinmascot");
  assert.equal(handleOf("https://www.x.com/litecoinmascot", "x.com"), "litecoinmascot");
  assert.equal(handleOf("https://t.me/lesterltc", "t.me"), "lesterltc");
  assert.equal(handleOf("https://twitter.com/litecoinmascot", "x.com"), "https://twitter.com/litecoinmascot");
  assert.equal(handleOf("https://xxcom/a", "x.com"), "https://xxcom/a", "the dot in the host is literal");
  assert.equal(handleOf("", "t.me"), "");
  for (const [v, base] of [["litecoinmascot", "x.com"], ["https://t.me/lesterltc", "t.me"], ["https://twitter.com/a", "x.com"]]) {
    assert.equal(prefixed(handleOf(prefixed(v, base), base), base), prefixed(v, base), "a field saved untouched keeps its link");
  }
});

test("a ticker in a line of figures is whole up to twelve characters and cut past that", () => {
  assert.equal(shortTicker("NOTUS"), "NOTUS");
  assert.equal(shortTicker("TWELVECHARSX"), "TWELVECHARSX");
  assert.equal(shortTicker("bnbxrpsolanatronhyperliquidzcashbchchainlink"), "bnbxrpsolan…");
  assert.equal([...shortTicker("🐸".repeat(40))].length, 12, "counted in characters, an emoji not cut in half");
  assert.equal(shortTicker("  PAD  "), "PAD");
});
