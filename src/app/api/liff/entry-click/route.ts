import { readEntryTrace } from "@/lib/liff/entry-trace";

export function POST(request: Request) {
  const trace = readEntryTrace(request.headers);
  if (request.headers.get("origin") !== new URL(request.url).origin || !trace ||
    !trace.source.startsWith("member_")) return new Response(null, { status: 400 });
  console.info("[liff-entry-click]", trace);
  return new Response(null, { status: 204 });
}
