import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  REMINDER_DIAGNOSTIC_CHECKSUM,
  REMINDER_DIAGNOSTIC_MIGRATION_FILE,
  REMINDER_RETRY_LINKS_CHECKSUM,
  REMINDER_RETRY_LINKS_MIGRATION_FILE,
  isReminderDiagnosticDirectConnection,
  runReminderDiagnosticMigration,
  runReminderRetryLinksMigration,
} from "./reminder-diagnostic-production-migration.mjs";

const repository = "rock7652-beep/steamfoot-booking";
const workflow = ".github/workflows/reminder-diagnostic-migration.yml";
const productionProject = "qijlnhtpbintanzpxkvf";

export function validateReminderMigrationJob(env, checkedOutSha) {
  if (env.GITHUB_ACTIONS !== "true" || env.GITHUB_EVENT_NAME !== "workflow_dispatch"
    || env.GITHUB_REPOSITORY !== repository || env.GITHUB_REF !== "refs/heads/main"
    || env.GITHUB_REF_PROTECTED !== "true"
    || env.GITHUB_WORKFLOW_REF !== `${repository}/${workflow}@refs/heads/main`
    || env.GITHUB_WORKFLOW_SHA !== env.GITHUB_SHA) {
    throw new Error("reminder_migration_job_scope_rejected");
  }
  if (!/^[a-f0-9]{40}$/.test(env.REMINDER_MIGRATION_APPROVED_SHA ?? "")
    || env.REMINDER_MIGRATION_APPROVED_SHA !== env.GITHUB_SHA || checkedOutSha !== env.GITHUB_SHA) {
    throw new Error("reminder_migration_job_approval_rejected");
  }
  if (env.REMINDER_MIGRATION_CONFIRMATION === "APPLY_1730_ONLY") {
    return { file: REMINDER_DIAGNOSTIC_MIGRATION_FILE, checksum: REMINDER_DIAGNOSTIC_CHECKSUM, run: runReminderDiagnosticMigration };
  }
  if (env.REMINDER_MIGRATION_CONFIRMATION === "APPLY_1737_ONLY") {
    return { file: REMINDER_RETRY_LINKS_MIGRATION_FILE, checksum: REMINDER_RETRY_LINKS_CHECKSUM, run: runReminderRetryLinksMigration };
  }
  throw new Error("reminder_migration_job_approval_rejected");
}

async function main() {
  const checkedOutSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const target = validateReminderMigrationJob(process.env, checkedOutSha);
  const sql = readFileSync(target.file);
  if (createHash("sha256").update(sql).digest("hex") !== target.checksum) {
    throw new Error("reminder_migration_job_checksum_mismatch");
  }
  if (process.argv.length === 3 && process.argv[2] === "--check") {
    console.log("reminder_migration_job_scope_and_checksum_verified");
    return;
  }
  if (process.argv.length !== 2) throw new Error("reminder_migration_job_arguments_rejected");

  const hour = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Taipei", hour: "2-digit", hourCycle: "h23",
  }).format(new Date());
  if (hour === "18") throw new Error("reminder_migration_job_reminder_window_rejected");

  const connection = process.env.DIRECT_URL;
  if (!isReminderDiagnosticDirectConnection(connection, productionProject)) {
    throw new Error("reminder_migration_job_direct_connection_rejected");
  }
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient({ datasourceUrl: connection });
  try {
    await target.run(prisma, async (args) => {
      try {
        execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), ...args], {
          env: { PATH: process.env.PATH, DIRECT_URL: connection },
          timeout: 120000,
          stdio: "ignore",
        });
        return { exitCode: 0 };
      } catch {
        return { exitCode: 1 };
      }
    }, console.log);
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    const code = error instanceof Error && /^(?:reminder_migration_job|reminder_diagnostic|single_migration)_[a-z_]+$/.test(error.message)
      ? error.message
      : "reminder_migration_job_unexpected_failure";
    console.error(code);
    process.exitCode = 1;
  });
}
