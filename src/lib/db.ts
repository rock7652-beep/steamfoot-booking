import { withMusicRetirement } from "@/lib/music-retirement";
import {withExplicitRelationJoins} from "./explicit-relation-joins";
import { assertMusicOpeningRuntimeIsolation, withMusicOpeningRuntimeSchema } from "@/lib/music-opening-preview-isolation";
import { isGuideUiPreview, createGuideUiDisabledClient } from "../../scripts/guide-ui-preview-scope.mjs";
import { Prisma, PrismaClient } from "@prisma/client";
import { assertStoreMemberWorkorderReviewOnly } from "../../scripts/store-member-workorder-review-gate.mjs";
assertStoreMemberWorkorderReviewOnly();
import { buildDatabaseUrl } from "@/lib/database-url";
import { prismaConnection } from "@/lib/database-driver-adapter";
import { withAuditDatabaseContext } from "@/lib/audit-db-context";
import { guardedSportsSharedCardPreviewClient } from "@/lib/sports-shared-card-preview";

assertMusicOpeningRuntimeIsolation();

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

/**
 * Append connection-pool params to DATABASE_URL.
 *
 * 1. 偵測 Supabase transaction pooler（host 含 "pooler.supabase.com" 或 port 6543）→
 *    自動加 `pgbouncer=true`。否則 Prisma 會在 transaction-mode pgBouncer 上嘗試
 *    prepared statements 然後失敗 / 重新 prepare，每 query 多一次 round-trip。
 *
 * 2. 未指定 `connection_limit` 時：
 *    - Serverless（VERCEL=1）→ `1`（每個 lambda 一條，避免 pool 耗盡）
 *    - 其他（本機 dev / 長壽 process）→ `5`
 *
 * 3. 預設不覆寫 URL 已自帶的參數。明確設定 DATABASE_CONNECTION_LIMIT=1/2
 *    時只覆寫用戶端連線上限，供部署調校；不改資料庫全域上限。
 *
 * 4. DATABASE_DRIVER_ADAPTER=1（預設關閉）時改用 node-postgres 連線，見 database-driver-adapter.ts。
 *
 * 參考：https://www.prisma.io/docs/orm/prisma-client/setup-and-configuration/databases-connections/pgbouncer
 */
export const prisma: PrismaClient = isGuideUiPreview()
  ? createGuideUiDisabledClient() as PrismaClient
  : guardedSportsSharedCardPreviewClient(
  () => globalForPrisma.prisma,
  () => withAuditDatabaseContext(withMusicRetirement(withMusicOpeningRuntimeSchema(withExplicitRelationJoins(new PrismaClient({
    ...prismaConnection(buildDatabaseUrl()),
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  }))), Prisma.dmmf.datamodel.models), true),
);

if (!isGuideUiPreview() && (
  process.env.NODE_ENV !== "production" ||
  (process.env.VERCEL_ENV === "preview" &&
    process.env.VERCEL_GIT_COMMIT_REF === "codex/hq-module-foundation")
))
  globalForPrisma.prisma = prisma;
