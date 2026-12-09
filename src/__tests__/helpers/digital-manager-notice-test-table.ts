import { readFileSync } from "node:fs";

/** The reminder-center table is created by SQL migrations, not `prisma db push`:
 * install the production DDL (without the Store FK, so fixtures can truncate stores). */
export async function installDigitalManagerNoticeTable(db: { $executeRawUnsafe: (sql: string) => Promise<unknown> }) {
  const ddl = readFileSync("scripts/sql/digital-manager-notice-candidate.sql", "utf8")
    .match(/CREATE TABLE IF NOT EXISTS public\."DigitalManagerNotice" \([\s\S]*?\n\);/)?.[0];
  if (!ddl) throw Error("Missing digital manager notice DDL");
  await db.$executeRawUnsafe(ddl.replace(' REFERENCES public."Store"(id) ON DELETE RESTRICT', ""));
  // Columns added by later migrations (reminder-center read state and publish time).
  await db.$executeRawUnsafe(`ALTER TABLE public."DigitalManagerNotice"
    ADD COLUMN IF NOT EXISTS "publishedAt" timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN IF NOT EXISTS "readAt" timestamptz, ADD COLUMN IF NOT EXISTS "readById" text, ADD COLUMN IF NOT EXISTS "readByName" text`);
}
