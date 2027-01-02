"use server";

import { z } from "zod";
import { AppError, handleActionError } from "@/lib/errors";
import { requireWritablePermission } from "@/lib/permissions";
import { resolveWriteStoreId } from "@/lib/store";
import { requireStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { readStoreAiModule, storeAiModuleServing } from "@/server/services/store-ai-module";
import { runStoreAiTrial, StoreAiTrialError, STORE_AI_TRIAL_MESSAGE_MAX, type StoreAiTrialResult } from "@/server/services/store-ai-trial";
import type { ActionResult } from "@/types";

const input = z.object({
  storeId: z.string().min(1),
  message: z.string().min(1).max(STORE_AI_TRIAL_MESSAGE_MAX),
  recent: z.array(z.object({ speaker: z.enum(["user", "assistant"]), text: z.string().max(1200), checkedSlots: z.literal(true).optional() })).max(6),
});

/** Simulated chat only: no customer data, no store operation, no LINE message. */
export async function sendAiButlerTrialMessage(raw: unknown): Promise<ActionResult<StoreAiTrialResult>> {
  try {
    const user = await requireWritablePermission("business_hours.manage");
    const storeId = await resolveWriteStoreId(user);
    const data = input.parse(raw);
    if (data.storeId !== storeId) throw new AppError("CONFLICT", "門市已切換，請重新整理後再試聊");
    await requireStoreFeature(storeId, FEATURES.AI_BUTLER);
    const aiModule = await readStoreAiModule(storeId);
    if (!aiModule || !(await storeAiModuleServing(storeId, aiModule))) throw new AppError("FORBIDDEN", "此模組尚未開放 AI 試聊");
    return { success: true, data: await runStoreAiTrial({ storeId, module: aiModule, actorUserId: user.id, message: data.message, recent: data.recent }) };
  } catch (error) {
    if (error instanceof StoreAiTrialError) return { success: false, error: error.message };
    return handleActionError(error);
  }
}
