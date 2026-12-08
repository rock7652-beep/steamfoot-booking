// A whole database of its own for a PostgreSQL suite that truncates shared tables and whose service code names
// public."…" tables (so a per-file schema cannot isolate it). Used when the isolated QA framework supplies its
// disposable admin URL (*_PG_URL); the database is built like the CI job (`prisma db push` on an empty database).
// Loopback or local-socket servers only: never a hosted database.
import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

export async function createOwnPgDatabase(adminUrl: string | undefined, prefix: string): Promise<boolean> {
  if (!adminUrl) return false;
  const url = new URL(adminUrl);
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw Error("Disposable local PostgreSQL only");
  const name = `${prefix}_${process.pid}_${Date.now()}`;
  const admin = new PrismaClient({ datasourceUrl: adminUrl });
  try { await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`); } finally { await admin.$disconnect(); }
  url.pathname = `/${name}`;
  const own = url.toString();
  execFileSync("node_modules/.bin/prisma", ["db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: own, DIRECT_URL: own }, stdio: "pipe", maxBuffer: 16 * 1024 * 1024,
  });
  process.env.DATABASE_URL = own;
  process.env.DIRECT_URL = own;
  return true;
}
