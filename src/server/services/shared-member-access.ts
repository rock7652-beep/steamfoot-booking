import "server-only";
import { messengerTestAllowed } from "./messenger-private-test";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { verifiedChannelCustomer } from "@/lib/verified-channel-customer";
import { prisma } from "@/lib/db";
import { hasStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { isStoreBookableStatus } from "@/lib/store-operating-status";
import { resolveCentralMemberCustomerForStore } from "@/server/services/central-member-resolver";
import { readAiButlerSettings } from "@/server/services/ai-butler-settings";
import { readStoreAiModule, storeAiModuleServing } from "@/server/services/store-ai-module";

export async function sharedMemberAccess(storeId: string) {
  const user = verifiedChannelCustomer() ?? (await auth())?.user;
  if (!user || user.role !== "CUSTOMER" || !user.customerId || user.storeId !== storeId) return null;
  const member = await resolveCentralMemberCustomerForStore(user.id, storeId);
  if (!member || member.customerId !== user.customerId || !isStoreBookableStatus(z.enum(["ACTIVE", "TRIAL", "PAUSED", "INACTIVE"]).parse(member.storeOperatingStatus))) return null;
  const active = await prisma.user.findFirst({ where: { id: user.id, status: "ACTIVE" }, select: { id: true } });
  if (!active) return null;
  for (const feature of [FEATURES.AI_BUTLER, FEATURES.BASIC_BOOKING, FEATURES.MEMBER_PORTAL])
    if (!await hasStoreFeature(storeId, feature)) return null;
  const moduleId = await readStoreAiModule(storeId);
  if (!moduleId || !await storeAiModuleServing(storeId, moduleId)) return null;
  if (moduleId === "course") {
    const link = await prisma.staffMemberLink.findUnique({
      where: { uq_staff_member_link_user_store: { userId: user.id, storeId } }, select: { courseMemberEnabled: true },
    });
    if (link?.courseMemberEnabled === false) return null;
  }
  const { settings, updatedAt } = await readAiButlerSettings(storeId);
  if (!settings.enabled && !messengerTestAllowed(storeId, updatedAt, user.id)) return null;
  return { moduleId, settings, member, userId: user.id };
}
