import { traceStoreProviderAcceptance } from "@/server/services/store-provider-acceptance-trace";

export const dynamic = "force-dynamic";

/** TEMPORARY acceptance diagnostics: why the member page did not follow an offered hop (no-op outside the isolated acceptance Preview). */
export async function POST(req: Request): Promise<Response> {
  try {
    const body = await req.json() as { reason?: unknown };
    const reason = typeof body.reason === "string" ? body.reason.slice(0, 40) : "unknown";
    await traceStoreProviderAcceptance("client_not_followed", { reason, uaLine: /\bLine\/\d/i.test(req.headers.get("user-agent") ?? "") });
  } catch { /* ignore */ }
  return new Response(null, { status: 204 });
}
