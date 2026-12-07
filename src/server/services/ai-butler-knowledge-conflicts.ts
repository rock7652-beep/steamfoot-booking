import "server-only";
import { prisma } from "@/lib/db";
import { coursePrisma } from "@/lib/course-db";
import { beautyPrisma } from "@/lib/beauty-db";
import { knowledgeConflictHint, knowledgeConflicts, type PricedItem } from "@/lib/ai-butler-knowledge-conflicts";
import type { AiButlerSettings } from "@/lib/ai-butler-settings";
import { readStoreAiModule } from "./store-ai-module";

/**
 * M5 K5: the store's current valid prices by item, from the one official source per module (蒸足 plans; 課程 point
 * plans; 美業 services, their trial price, and plans). Every active item counts, customer-facing or not: a note may
 * rightly mention a member-only plan's price. This store only.
 */
async function storePricedItems(storeId: string): Promise<PricedItem[]> {
  const aiModule = await readStoreAiModule(storeId);
  if (aiModule === "course") return (await coursePrisma.coursePointPlan.findMany({ where: { storeId, isActive: true }, select: { name: true, price: true }, take: 100 }))
    .filter((p) => p.price > 0).map((p) => ({ name: p.name, prices: [p.price] }));
  if (aiModule === "beauty") {
    const [services, plans] = await Promise.all([
      beautyPrisma.beautyService.findMany({ where: { storeId, active: true }, select: { name: true, price: true, trialPrice: true }, take: 200 }),
      beautyPrisma.beautyPlan.findMany({ where: { storeId, active: true }, select: { name: true, price: true }, take: 100 }),
    ]);
    return [...services.map((s) => ({ name: s.name, prices: [s.price, ...(s.trialPrice ? [s.trialPrice] : [])].filter((n) => n > 0) })),
      ...plans.map((p) => ({ name: p.name, prices: p.price > 0 ? [p.price] : [] }))];
  }
  return (await prisma.servicePlan.findMany({ where: { storeId, isActive: true }, select: { name: true, price: true }, take: 100 }))
    .map((p) => ({ name: p.name, prices: Number(p.price) > 0 ? [Number(p.price)] : [] }));
}

/** Short hints for the saved supplementary knowledge; never blocks or changes anything (a failed read gives none). */
export async function aiButlerKnowledgeHints(storeId: string, knowledge: AiButlerSettings["knowledge"]): Promise<string[]> {
  if (!Object.values(knowledge).some((text) => text && /\d/.test(text))) return [];
  const items = await storePricedItems(storeId).catch(() => []);
  return knowledgeConflicts(knowledge, items).map(knowledgeConflictHint);
}
