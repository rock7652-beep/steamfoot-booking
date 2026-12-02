"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/permissions";
import { assertStoreAccess } from "@/lib/manager-visibility";
import { AppError, handleActionError } from "@/lib/errors";
import { forgetStoreAiMemories, STORE_AI_MEMORY_KEYS } from "@/server/services/store-ai-customer-memory";
import type { ActionResult } from "@/types";

/** AI Native Framework D: the store removes one item the store AI remembers about a member (or all of them). */
export async function deleteCustomerAiMemory(customerId: string, key: string | null): Promise<ActionResult<{ removed: number }>> {
  try {
    const actor = await requirePermission("customer.update");
    z.string().min(1).max(100).parse(customerId);
    const parsedKey = key === null ? undefined : z.enum(STORE_AI_MEMORY_KEYS).parse(key);
    const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, storeId: true } });
    if (!customer) throw new AppError("NOT_FOUND", "顧客不存在");
    assertStoreAccess(actor, customer.storeId);
    const removed = await forgetStoreAiMemories(customer.storeId, customer.id, parsedKey);
    await prisma.auditLog.create({ data: { actorUserId: actor.id, targetType: "Customer", targetId: customer.id,
      action: "DELETE_CUSTOMER_AI_MEMORY", afterJson: { storeId: customer.storeId, key: parsedKey ?? "ALL", removed } } });
    revalidatePath(`/dashboard/customers/${customerId}`);
    return { success: true, data: { removed } };
  } catch (error) {
    return handleActionError(error);
  }
}
