import { readEntryTrace } from "@/lib/liff/entry-trace";

// Only allow fixed event names. Never log the request body, URL or LINE data.
export function POST(request: Request) {
  const stage = request.headers.get("x-health-stage") ?? "";
  const reason = request.headers.get("x-health-reason") ?? "";
  const reference = request.headers.get("x-health-reference") ?? "";
  if (request.headers.get("origin") !== new URL(request.url).origin ||
      !["init", "verify", "summary", "redirect"].includes(stage) ||
      !["timeout", "failed", "expired", "opened", "ready", "recovered"].includes(reason) ||
      !/^[a-f0-9]{8}$/.test(reference)) {
    return new Response(null, { status: 400 });
  }
  const trace = readEntryTrace(request.headers);
  if (["opened", "ready", "recovered"].includes(reason)) {
    if (!trace || trace.page !== "health" || trace.reference !== reference) return new Response(null, { status: 400 });
    console.info("[liff-health-load]", { ...trace, stage, reason });
  } else console.warn("[liff-health-load]", { ...trace, stage, reason, reference });
  return new Response(null, { status: 204 });
}
