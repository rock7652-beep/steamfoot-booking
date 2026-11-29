import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSteamButlerLineSecret } from "@/lib/line-config";

import {
  brandProfileSchema,
  emptyBrandProfile,
  type BrandProfile,
} from "./brand-ai-dialogue";
export type BrandTurn = { speaker: "user" | "assistant"; text: string };
export type BrandMemory = {
  scopeKey: string;
  sessionId: string;
  revision: number;
  profile: BrandProfile;
  recent: BrandTurn[];
  /** Model requests in this 30-minute session, any outcome (abnormal-traffic guard only). */
  turns: number;
};
// Short-term session context only: at most 6 turns, each truncated, stored in the
// same row and removed with the 30-minute session (purgeExpiredBrandMemory).
export const BRAND_MEMORY_TURNS = 6;
export const BRAND_MEMORY_TURN_CHARS = 500;
const turnSchema = z.object({ speaker: z.enum(["user", "assistant"]),
  text: z.string().max(BRAND_MEMORY_TURN_CHARS) }).strict();
function readState(value: unknown): { profile: BrandProfile; recent: BrandTurn[]; turns: number } {
  const { recent, turns, ...profile } = (value ?? {}) as Record<string, unknown>;
  return {
    turns: z.number().int().nonnegative().catch(0).parse(turns ?? 0),
    profile: brandProfileSchema.parse(profile),
    recent: z.array(turnSchema).max(BRAND_MEMORY_TURNS).catch([]).parse(recent ?? []),
  };
}
export function appendBrandTurns(recent: BrandTurn[], question: string, answer: string): BrandTurn[] {
  const clip = (text: string) => text.slice(0, BRAND_MEMORY_TURN_CHARS);
  return [...recent, { speaker: "user" as const, text: clip(question) },
    { speaker: "assistant" as const, text: clip(answer) }].slice(-BRAND_MEMORY_TURNS);
}

export function brandMemoryKey(userId: string) {
  const secret = getSteamButlerLineSecret();
  if (!secret) throw Error("BRAND_MEMORY_UNAVAILABLE");
  return createHmac("sha256", secret)
    .update("brand-line-memory-v2\0")
    .update(userId)
    .digest("hex");
}

/** Bounded profile plus at most 6 short recent turns; never userId, and cleared with the session. */
export async function loadBrandMemory(
  userId: string,
  database = prisma,
): Promise<BrandMemory> {
  const scopeKey = brandMemoryKey(userId);
  return database.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(1600, hashtext(${scopeKey}))`;
      const [{ now }] = await tx.$queryRaw<
        { now: Date }[]
      >`SELECT clock_timestamp() AS now`;
      const previous = await tx.brandAiConversation.findUnique({
        where: { scopeKey },
      });
      if (previous && previous.expiresAt > now)
        return { ...previous, ...readState(previous.profile) };
      // New UUID prevents a late response for an expired session reviving it.
      const row = await tx.brandAiConversation.upsert({
        where: { scopeKey },
        create: {
          scopeKey,
          sessionId: randomUUID(),
          profile: emptyBrandProfile,
          expiresAt: new Date(now.getTime() + 30 * 60_000),
        },
        update: {
          sessionId: randomUUID(),
          profile: emptyBrandProfile,
          revision: 0,
          expiresAt: new Date(now.getTime() + 30 * 60_000),
        },
      });
      return { ...row, ...readState(row.profile) };
    },
    { maxWait: 2000, timeout: 5000 },
  );
}

export async function brandMemoryCurrent(
  memory: BrandMemory,
  database = prisma,
) {
  const [row] = await database.$queryRaw<
    { valid: boolean }[]
  >`SELECT EXISTS(SELECT 1 FROM "BrandAiConversation"
    WHERE "scopeKey"=${memory.scopeKey} AND "sessionId"=${memory.sessionId}::uuid
    AND revision=${memory.revision} AND "expiresAt">clock_timestamp()) AS valid`;
  return row.valid;
}

export async function saveBrandMemory(
  memory: BrandMemory,
  profile: BrandProfile,
  database = prisma,
  recent: BrandTurn[] = memory.recent ?? [],
) {
  const safeProfile = { ...brandProfileSchema.parse(profile),
    recent: z.array(turnSchema).max(BRAND_MEMORY_TURNS).parse(recent) };
  // The burst counter is owned by reserveBrandSessionTurn; keep the stored value.
  const updated = await database.$executeRaw`UPDATE "BrandAiConversation"
    SET profile = ${JSON.stringify(safeProfile)}::jsonb
        || jsonb_build_object('turns', COALESCE(profile->'turns', '0'::jsonb)),
      revision = revision + 1
    WHERE "scopeKey"=${memory.scopeKey} AND "sessionId"=${memory.sessionId}::uuid
      AND revision=${memory.revision} AND "expiresAt">clock_timestamp()`;
  return updated === 1;
}

/**
 * Abnormal-traffic guard: atomically count this request against the current
 * 30-minute session BEFORE any model call, whatever the outcome (answer,
 * handoff, fallback or failure). Does not change the revision used by CAS.
 */
export async function reserveBrandSessionTurn(
  memory: BrandMemory,
  limit: number,
  database = prisma,
) {
  const rows = await database.$queryRaw<{ turns: number }[]>`UPDATE "BrandAiConversation"
    SET profile = jsonb_set(profile, '{turns}',
      to_jsonb(COALESCE((profile->>'turns')::int, 0) + 1))
    WHERE "scopeKey"=${memory.scopeKey} AND "sessionId"=${memory.sessionId}::uuid
      AND "expiresAt">clock_timestamp()
      AND COALESCE((profile->>'turns')::int, 0) < ${limit}
    RETURNING (profile->>'turns')::int AS turns`;
  return rows.length === 1;
}

export async function purgeExpiredBrandMemory(database = prisma) {
  // DB time, bounded batch; the scheduled job also runs while the AI is off.
  return database.$executeRaw`DELETE FROM "BrandAiConversation" WHERE "scopeKey" IN
    (SELECT "scopeKey" FROM "BrandAiConversation" WHERE "expiresAt" <= clock_timestamp() ORDER BY "expiresAt" LIMIT 1000) AND "expiresAt" <= clock_timestamp()`;
}
