// What an image is, judged by its first bytes: the image proxy (/api/img)
// serves a logo under the type its bytes say, never the one the host
// declared. Pure, with no imports, so it runs on the server and in the
// browser alike.

/** The image type the first bytes say, or null: what gets stored is judged
 *  by its bytes, never by the label a client put on it. */
export function imageTypeOf(b: Uint8Array): string | null {
  const at = (i: number, ...v: number[]) => v.every((x, j) => b[i + j] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

/** The most pixels a logo may hold: 2,048 a side. A logo is shown at 72 px
 *  at most and the create form stores one of 128; an image is decoded whole
 *  whatever size it is shown at, and its file says little of that: a PNG of
 *  12 kB, small enough for a coin's metadata, can be 10,000 pixels a side,
 *  400 MB once decoded, in every browser that opens the list. */
export const MAX_LOGO_PIXELS = 2_048 * 2_048;

/** The width and height an image's header declares, or null where the bytes
 *  given do not reach it or are not one of the four raster types. PNG, GIF
 *  and WebP say it in their first 30 bytes; a JPEG says it in a frame header
 *  further in, after whatever segments come first. */
export function imageSizeOf(b: Uint8Array): { width: number; height: number } | null {
  const type = imageTypeOf(b);
  const be16 = (i: number) => (b[i] << 8) | b[i + 1];
  const le16 = (i: number) => b[i] | (b[i + 1] << 8);
  const le24 = (i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
  const ascii = (i: number, s: string) => [...s].every((c, j) => b[i + j] === c.charCodeAt(0));
  const size = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null);
  if (type === "image/png") {
    if (b.length < 24 || !ascii(12, "IHDR")) return null;
    // four bytes each, the first of them never set in an image a decoder takes
    return b[16] || b[20] ? size(2 ** 31, 2 ** 31) : size((b[17] << 16) | be16(18), (b[21] << 16) | be16(22));
  }
  if (type === "image/gif") return b.length < 10 ? null : size(le16(6), le16(8));
  if (type === "image/webp") {
    if (b.length < 30) return null;
    if (ascii(12, "VP8X")) return size(le24(24) + 1, le24(27) + 1);
    if (ascii(12, "VP8L")) {
      if (b[20] !== 0x2f) return null;
      const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
      return size((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    if (ascii(12, "VP8 ")) return b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a ? size(le16(26) & 0x3fff, le16(28) & 0x3fff) : null;
    return null;
  }
  if (type === "image/jpeg") {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      if (marker === 0xff) {
        i++; // fill bytes before a marker
        continue;
      }
      // a frame header: SOF0 to SOF15, the three markers in that range that are not one aside
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return size(be16(i + 7), be16(i + 5));
      if (marker === 0xd9 || marker === 0xda) return null; // the image's data, or its end, before any frame header
      i += 2 + (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) ? 0 : be16(i + 2));
    }
    return null;
  }
  return null;
}

/** Whether an image is one the site shows as a logo: one of the four raster
 *  types, of a size its header declares, within MAX_LOGO_PIXELS. */
export function logoSizeOk(b: Uint8Array): boolean {
  const s = imageSizeOf(b);
  return s !== null && s.width * s.height <= MAX_LOGO_PIXELS;
}
