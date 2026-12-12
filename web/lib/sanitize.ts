/** Creator-supplied metadata is untrusted: only render URLs with safe schemes. */
import { imageTypeOf, logoSizeOk } from "./imageType.ts";
import { siteLogoId } from "./site.ts";

/** For <a href>: http(s) only. Returns null when unsafe/empty. */
export function safeLink(url: string): string | null {
  const u = url.trim();
  if (!u) return null;
  try {
    const parsed = new URL(u);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.href;
  } catch {
    // no scheme: treat as https://<value> if it looks like a host
    if (/^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(u)) return `https://${u}`;
  }
  return null;
}

/** The https URL a logo lives at, for the server to fetch: ipfs:// through a
 *  gateway, http(s) as given; null for anything else. */
export function logoOrigin(url: string): string | null {
  const u = url.trim();
  if (!u) return null;
  if (u.startsWith("ipfs://")) return `https://ipfs.io/ipfs/${u.slice(7)}`;
  try {
    const parsed = new URL(u);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.href;
  } catch {
    /* fall through */
  }
  return null;
}

/** what was decided for an inline logo, by the string itself: a list renders each of its logos many times */
const inlineJudged = new Map<string, boolean>();

/** Whether an inline logo (a data URI in a coin's metadata) is one to show:
 *  base64 of a PNG, a JPEG, a WebP or a GIF by its own first bytes, of a
 *  size its header declares and within the site's limit (lib/imageType.ts).
 *  Not an SVG, which an <img> draws with every filter and reference in it,
 *  and not a raster of a hundred megapixels in twelve kilobytes: either
 *  costs a creator cents and every visitor's browser the decoding. */
export function inlineLogoOk(uri: string): boolean {
  const known = inlineJudged.get(uri);
  if (known !== undefined) return known;
  const ok = judgeInline(uri);
  if (inlineJudged.size >= 4_000) inlineJudged.clear();
  inlineJudged.set(uri, ok);
  return ok;
}
function judgeInline(uri: string): boolean {
  const m = /^data:image\/(png|jpeg|webp|gif);base64,/.exec(uri.slice(0, 32));
  if (!m) return false;
  const bytes = (chars: number): Uint8Array | null => {
    try {
      // whole groups of four characters, so a cut never lands inside one
      const bin = atob(uri.slice(m[0].length, m[0].length + chars));
      return Uint8Array.from(bin, (c) => c.charCodeAt(0));
    } catch {
      return null;
    }
  };
  const head = bytes(64);
  if (!head) return false;
  // a JPEG says its size after its first segments: read as far as a logo small enough for a coin's metadata goes
  const b = imageTypeOf(head) === "image/jpeg" ? (uri.length <= 120_000 ? bytes(120_000) : null) : head;
  return b !== null && logoSizeOk(b);
}

/** For <img src>: an inline raster image within the site's size limit, the
 *  site's own store (`/i/<id>`), or any other host through the site's image
 *  proxy (`/api/img`), so the page's policy can name no image host but this
 *  one. Null when unsafe or empty. */
export function safeLogo(url: string): string | null {
  const u = url.trim();
  if (!u) return null;
  if (u.startsWith("data:")) return inlineLogoOk(u) ? u : null;
  // a logo the site stored: serve it from wherever the site lives today
  const own = siteLogoId(u);
  if (own) return `/i/${own}`;
  const origin = logoOrigin(u);
  if (!origin) return null;
  // http hosts cannot be fetched from a page served over https either way
  return `/api/img?u=${encodeURIComponent(origin.replace(/^http:/, "https:"))}`;
}

/** What a creator types for a social link, stored as a full URL: a handle
 *  (with or without @) becomes https://<base>/<handle>, a URL stays as
 *  typed, an empty field stays empty. The create form and the creator's
 *  panel store links the same way. */
export function prefixed(value: string, base: string): string {
  const v = value.trim();
  if (!v) return "";
  if (v.startsWith("http://") || v.startsWith("https://")) return v;
  return `https://${base}/${v.replace(/^@/, "")}`;
}

/** The handle a stored link shows in a field prefixed with <base>/: the
 *  part after https://<base>/ when the link is on that host, else the whole
 *  link, which prefixed() then keeps as typed. */
export function handleOf(url: string, base: string): string {
  const m = url.trim().match(new RegExp(`^https?://(www\\.)?${base.replace(/\./g, "\\.")}/(.+)$`, "i"));
  return m ? m[2] : url.trim();
}

/** A coin's ticker as a line of figures prints it ("1.2M TICKER", "Approve
 *  TICKER"): whole up to `max` characters, cut with an ellipsis past that.
 *  The create form holds a ticker to a few characters, but the contract
 *  holds it to nothing: a coin created straight on the pad carries what its
 *  creator sent, and one of seventy characters, printed whole, ran out of
 *  its card and over the next. Where the ticker is the heading itself it is
 *  printed whole and cut by its line. */
export function shortTicker(symbol: string, max = 12): string {
  const chars = [...symbol.trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
}

// control characters, the characters that turn the direction of the text
// after them (embeddings, overrides, isolates) and the ones with no width
// that are not part of an emoji or of a script's spelling
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\u200b\u2060\ufeff]/g;

/** A creator's text as the site prints it on one line (a name, a ticker):
 *  without the characters that are not seen and change what is, a line
 *  break among them. A name that turns the text's direction would print the
 *  figures beside it backwards, on its row and in a wallet's prompt. */
export function cleanLine(text: string): string {
  return text.replace(/[\r\n\t]+/g, " ").replace(UNSEEN, "").trim();
}

/** A coin's description as the site prints it: the same characters out, its
 *  line breaks kept, and the first `max` characters of it (the create form
 *  takes three hundred; the contract takes any number). */
export function cleanText(text: string, max = 600): string {
  const chars = [...text.replace(/\r\n?/g, "\n").replace(/[^\S\n]*\t[^\S\n]*/g, " ").replace(/(?!\n)[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\u200b\u2060\ufeff]/g, "").trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
}
