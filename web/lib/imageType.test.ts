// node --test --experimental-strip-types lib/imageType.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { imageSizeOf, imageTypeOf, logoSizeOk, MAX_LOGO_PIXELS } from "./imageType.ts";

test("an image is what its first bytes say, and nothing else is one", () => {
  assert.equal(imageTypeOf(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])), "image/png");
  assert.equal(imageTypeOf(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(imageTypeOf(Buffer.from("GIF89a")), "image/gif");
  assert.equal(imageTypeOf(Buffer.from("RIFF\0\0\0\0WEBPVP8 ")), "image/webp");
  assert.equal(imageTypeOf(Buffer.from("<svg xmlns")), null);
  assert.equal(imageTypeOf(Buffer.from("<html><script>1</script>")), null, "a page is not an image");
  assert.equal(imageTypeOf(new Uint8Array(0)), null);
});

test("an image's size is what its header declares, in each of the four types", () => {
  const png = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(png);
  png.write("IHDR", 12, "latin1");
  png.writeUInt32BE(10_000, 16);
  png.writeUInt32BE(9_000, 20);
  assert.deepEqual(imageSizeOf(png), { width: 10_000, height: 9_000 });
  assert.equal(imageSizeOf(png.subarray(0, 20)), null, "cut before the size");

  const gif = Buffer.alloc(13);
  gif.write("GIF89a", 0, "latin1");
  gif.writeUInt16LE(640, 6);
  gif.writeUInt16LE(480, 8);
  assert.deepEqual(imageSizeOf(gif), { width: 640, height: 480 });

  const webp = (kind: string, fill: (b: Buffer) => void) => {
    const b = Buffer.alloc(40);
    b.write("RIFF", 0, "latin1");
    b.write("WEBP", 8, "latin1");
    b.write(kind, 12, "latin1");
    fill(b);
    return b;
  };
  // lossy: the frame tag, the start code, then 14 bits of width and of height
  assert.deepEqual(imageSizeOf(webp("VP8 ", (b) => { Buffer.from([0x9d, 0x01, 0x2a]).copy(b, 23); b.writeUInt16LE(128, 26); b.writeUInt16LE(96, 28); })), { width: 128, height: 96 });
  // lossless: a signature byte, then width - 1 and height - 1 in 14 bits each
  assert.deepEqual(imageSizeOf(webp("VP8L", (b) => { b[20] = 0x2f; b.writeUInt32LE((300 - 1) | ((200 - 1) << 14), 21); })), { width: 300, height: 200 });
  // extended: the canvas, width - 1 and height - 1 in 24 bits each
  assert.deepEqual(imageSizeOf(webp("VP8X", (b) => { b.writeUIntLE(16_383 - 1, 24, 3); b.writeUIntLE(16_383 - 1, 27, 3); })), { width: 16_383, height: 16_383 });
  assert.equal(imageSizeOf(webp("ALPH", () => {})), null);

  // a JPEG: an application segment first, then the frame header with height before width
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, ...new Array(14).fill(0)]);
  const sof = Buffer.from([0xff, 0xc2, 0x00, 0x11, 0x08, 0x0b, 0xb8, 0x0f, 0xa0, 0x03, ...new Array(9).fill(0)]);
  assert.deepEqual(imageSizeOf(Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof])), { width: 4_000, height: 3_000 });
  assert.equal(imageSizeOf(Buffer.concat([Buffer.from([0xff, 0xd8]), app0])), null, "no frame header in what was read");
  // a table of codes (C4) is not a frame header
  const dht = Buffer.from([0xff, 0xc4, 0x00, 0x04, 0x00, 0x00]);
  assert.deepEqual(imageSizeOf(Buffer.concat([Buffer.from([0xff, 0xd8]), dht, sof])), { width: 4_000, height: 3_000 });

  assert.equal(imageSizeOf(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/>")), null);
  assert.equal(imageSizeOf(new Uint8Array(0)), null);
});

test("a logo holds 2,048 pixels a side at most", () => {
  const png = (w: number, h: number) => {
    const b = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(b);
    b.write("IHDR", 12, "latin1");
    b.writeUInt32BE(w, 16);
    b.writeUInt32BE(h, 20);
    return b;
  };
  assert.equal(MAX_LOGO_PIXELS, 4_194_304);
  assert.equal(logoSizeOk(png(128, 128)), true);
  assert.equal(logoSizeOk(png(2048, 2048)), true);
  assert.equal(logoSizeOk(png(4096, 1024)), true, "the same pixels in another shape");
  assert.equal(logoSizeOk(png(2048, 2049)), false);
  assert.equal(logoSizeOk(png(30_000, 30_000)), false);
  assert.equal(logoSizeOk(png(0x8000_0000, 1)), false, "a width no decoder takes");
  assert.equal(logoSizeOk(Buffer.from("not an image")), false);
});
