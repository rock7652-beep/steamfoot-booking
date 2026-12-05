import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { resolveStoreProviderAcceptanceLiff } from "@/lib/liff/central-member-config";

type TraceValue = string | number | boolean | null;

/**
 * TEMPORARY acceptance diagnostics (2026-12-05, PR #1687): runs only on the isolated acceptance Preview
 * (exact branch, Vercel preview, both connections on the isolated database: resolveStoreProviderAcceptanceLiff),
 * so the store-Provider login decision path can be read without runtime-log access. The table exists only in
 * the isolated database. Never records tokens, phone numbers, names or raw LINE ids (only an 8-char hash).
 * Remove after acceptance.
 */
export async function traceStoreProviderAcceptance(stage: string, data: Record<string, TraceValue>): Promise<void> {
  if (!resolveStoreProviderAcceptanceLiff()) return;
  const row = { ...data, commit: (process.env.VERCEL_GIT_COMMIT_SHA ?? "local").slice(0, 7) };
  try {
    await prisma.$executeRaw`INSERT INTO public.acceptance_login_trace(stage, data) VALUES (${stage.slice(0, 40)}, ${JSON.stringify(row)}::jsonb)`;
  } catch {
    // Diagnostics never affect the login.
  }
}

export const traceSubject = (lineUserId: string | null | undefined) =>
  lineUserId ? createHash("sha256").update(lineUserId).digest("hex").slice(0, 8) : null;
