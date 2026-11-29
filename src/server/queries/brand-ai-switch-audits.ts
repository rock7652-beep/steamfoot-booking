import "server-only";
import { prisma } from "@/lib/db";

export type BrandAiAuditEntry = { id: string; enabled: boolean; actor: string | null; at: string };

/** Latest HQ switch audit entries; callers must already be authorized HQ admins. */
export async function readBrandAiSwitchAudits(): Promise<BrandAiAuditEntry[]> {
  const rows = await prisma.auditLog.findMany({
    where: { module: "brand_ai", targetType: "BrandAiControl" },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: { id: true, action: true, createdAt: true, actor: { select: { name: true } } },
  });
  return rows.map((row) => ({ id: row.id, enabled: row.action === "BRAND_AI_ENABLED", actor: row.actor?.name ?? null, at: row.createdAt.toISOString() }));
}
