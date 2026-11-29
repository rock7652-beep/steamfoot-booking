import "server-only";
import { prisma } from "@/lib/db";
import { requireWritablePermission } from "@/lib/permissions";
import { resolveWriteStoreId } from "@/lib/store";
import { getStoreIndustryModule } from "@/lib/industry-module-server";
import { AppError, handleActionError } from "@/lib/errors";
import { revalidateShopConfigInRoute } from "@/lib/revalidation";
import { revalidatePath } from "next/cache";
import { steamCutoffSaveInput } from "@/lib/steam-booking-cutoff-settings";
import { settingsSaveUncertain } from "./settings-save-error";
import { readSteamBookingLeadMinutes } from "./steam-booking-cutoff";

export async function saveSteamBookingCutoff(input: unknown) {
  try {
    const user = await requireWritablePermission("business_hours.manage");
    const storeId = await resolveWriteStoreId(user);
    const value = steamCutoffSaveInput.parse(input);
    if (value.expectedStoreId !== storeId) throw new AppError("CONFLICT", "門市已切換，請重新開啟設定");
    if (await getStoreIndustryModule(storeId) !== "steamfoot") throw new AppError("FORBIDDEN", "請使用此門市專用的預約設定");
    const data = await prisma.$transaction(async tx => {
      const stores = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Store" WHERE id=${storeId} FOR UPDATE`;
      if (!stores.length) throw new AppError("CONFLICT", "門市不存在");
      const current = await readSteamBookingLeadMinutes(storeId, tx);
      if (current !== value.values.minutes) {
        if (String(current) !== value.expectedRevision) throw new AppError("CONFLICT", "截止設定已被修改，請重新開啟後再編輯");
        await tx.shopConfig.upsert({ where: { storeId }, create: { storeId, customerBookingLeadMinutes: value.values.minutes }, update: { customerBookingLeadMinutes: value.values.minutes } });
      }
      const minutes = await readSteamBookingLeadMinutes(storeId, tx);
      return { values: { minutes }, revision: String(minutes) };
    });
    let syncWarning = false;
    try { revalidateShopConfigInRoute(); revalidatePath("/dashboard/settings"); revalidatePath("/book"); } catch { syncWarning = true; }
    return { success: true as const, storeId, data, syncWarning };
  } catch (error) { return { ...handleActionError(error), uncertain: settingsSaveUncertain(error) }; }
}
