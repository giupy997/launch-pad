// Creator-supplied URLs are rendered only through these helpers.
//   node --test --experimental-strip-types lib/sanitize.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanLine, cleanText, handleOf, inlineLogoOk, logoOrigin, prefixed, safeLink, safeLogo, shortTicker } from "./sanitize.ts";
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

/** an inline PNG as far as its header: the signature and the IHDR's width and height */
const inlinePng = (width: number, height: number, declared = "image/png") => {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(b);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return `data:${declared};base64,${b.toString("base64")}`;
};

test("an inline logo is a raster image of a logo's size, whatever it says it is", () => {
  assert.equal(safeLogo(inlinePng(2048, 2048)), inlinePng(2048, 2048), "the limit itself");
  assert.equal(safeLogo(inlinePng(10_000, 10_000)), null, "a hundred megapixels in a few kilobytes");
  assert.equal(safeLogo(inlinePng(2049, 2048)), null);
  assert.equal(safeLogo(inlinePng(70_000, 70)), null, "the pixels count, not a side");
  assert.equal(safeLogo(inlinePng(4096, 1024)), inlinePng(4096, 1024));
  assert.equal(safeLogo(inlinePng(0, 128)), null);
  assert.equal(safeLogo("data:image/png;base64,AAAA"), null, "no header, no size, no logo");
  assert.equal(safeLogo("data:image/svg+xml;base64," + Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>").toString("base64")), null, "an SVG is drawn, not decoded");
  assert.equal(safeLogo("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>"), null);
  assert.equal(safeLogo(inlinePng(128, 128, "image/svg+xml")), null, "a type the site does not take, whatever the bytes");
  assert.equal(safeLogo("data:image/png;base64," + Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>").toString("base64")), null, "the bytes say what it is");
  assert.equal(safeLogo("data:text/html;base64,PGI+"), null);
  assert.equal(safeLogo("data:image/png;base64,%%%"), null, "not base64");
  // asked twice, answered the same
  assert.equal(inlineLogoOk(inlinePng(128, 128)), true);
  assert.equal(inlineLogoOk(inlinePng(128, 128)), true);
});

test("every other logo keeps its rules", () => {
  assert.equal(safeLogo("ipfs://QmX"), "/api/img?u=" + encodeURIComponent("https://ipfs.io/ipfs/QmX"), "ipfs through a gateway, through the proxy");
  assert.equal(safeLogo("https://example.com/a.png"), "/api/img?u=" + encodeURIComponent("https://example.com/a.png"), "another host, through the proxy");
  assert.equal(safeLogo("http://example.com/a.png"), "/api/img?u=" + encodeURIComponent("https://example.com/a.png"), "http upgraded");
  assert.equal(logoOrigin("ipfs://QmX"), "https://ipfs.io/ipfs/QmX");
  assert.equal(logoOrigin("https://example.com/a.png"), "https://example.com/a.png");
  assert.equal(logoOrigin("javascript:alert(1)"), null);
  assert.equal(safeLogo(inlinePng(128, 128)), inlinePng(128, 128), "an inline logo as the create form makes it");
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


test("a creator's text is printed without the characters that are not seen", () => {
  assert.equal(cleanLine("Notus"), "Notus");
  assert.equal(cleanLine("  Notus\u202e ★ Official"), "Notus ★ Official", "a direction override");
  assert.equal(cleanLine("\u2066No\u200btus\u2069\ufeff"), "Notus");
  assert.equal(cleanLine("two\nlines\tof it"), "two lines of it");
  assert.equal(cleanLine("a\u0000b\u0007c\u009fd"), "abcd");
  assert.equal(cleanLine("👨‍👩‍👧 family"), "👨‍👩‍👧 family", "the joiner inside an emoji stays");
  assert.equal(cleanLine("می‌خواهم"), "می‌خواهم", "and the non-joiner a script spells with");
  assert.equal(cleanLine("ChatGPT ORACLE — The AI Oracle"), "ChatGPT ORACLE — The AI Oracle");
  assert.equal(cleanText("first line\r\nsecond\u202e line\n\nthird"), "first line\nsecond line\n\nthird", "a description keeps its lines");
  assert.equal([...cleanText("x".repeat(23_000))].length, 600);
  assert.equal(cleanText("x".repeat(300)), "x".repeat(300), "what the create form takes, whole");
  assert.equal(cleanText("   "), "");
});
