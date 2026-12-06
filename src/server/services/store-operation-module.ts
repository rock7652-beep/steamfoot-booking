import "server-only";
import { prisma } from "@/lib/db";
import type { OperationModule } from "./operation-audit";

/**
 * The operation-record module of a store's shared work (customer requests and their reminder items): its actual
 * industry module (課程 resolves to 音樂／運動 when recorded). 美業 has no operation-record module of its own, so its
 * shared work is recorded as 共用店務. Read outside any transaction (the main client has a single connection).
 */
const AUDIT_MODULE: Partial<Record<string, OperationModule>> = { STEAMFOOT: "STEAM", COURSE: "COURSE" };
export async function storeOperationModule(storeId: string, database: Pick<typeof prisma, "store"> = prisma): Promise<OperationModule> {
  const store = await database.store.findUnique({ where: { id: storeId }, select: { industryModule: true } });
  return AUDIT_MODULE[store?.industryModule ?? ""] ?? "SHARED";
}
