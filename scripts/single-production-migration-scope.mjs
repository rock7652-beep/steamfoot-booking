import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function createSingleProductionMigrationScope({ id, file, checksum }) {
  const sql = readFileSync(file);
  if (createHash("sha256").update(sql).digest("hex") !== checksum) {
    throw new Error("single_migration_checksum_mismatch");
  }
  const directory = mkdtempSync(join(tmpdir(), "single-production-migration-"));
  const cleanup = () => rmSync(directory, { recursive: true, force: true });
  try {
    const migrations = join(directory, "migrations");
    mkdirSync(join(migrations, id), { recursive: true });
    writeFileSync(join(migrations, id, "migration.sql"), sql);
    writeFileSync(join(migrations, "migration_lock.toml"), 'provider = "postgresql"\n');
    const schema = join(directory, "schema.prisma");
    writeFileSync(schema, 'datasource db {\n provider = "postgresql"\n url = env("DIRECT_URL")\n}\n');
    return { directory, schema, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

export async function otherProductionMigrationHistoryFingerprint(db, id) {
  const [row] = await db.$queryRawUnsafe(`
    SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY id), '[]'::jsonb) AS entries
    FROM public._prisma_migrations AS m WHERE migration_name <> $1
  `, id);
  return createHash("sha256").update(JSON.stringify(row.entries)).digest("hex");
}
