import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ permission: vi.fn(), store: vi.fn(), industry: vi.fn(), configs: new Map<string, number>(), write: vi.fn() }));
vi.mock("@/lib/permissions", () => ({ requireWritablePermission: m.permission }));
vi.mock("@/lib/store", () => ({ resolveWriteStoreId: m.store }));
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: m.industry }));
vi.mock("@/lib/revalidation", () => ({ revalidateShopConfigInRoute: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => {
  const db = { shopConfig: {
    findUnique: vi.fn(async ({where}: {where: {storeId: string}}) => m.configs.has(where.storeId) ? {customerBookingLeadMinutes:m.configs.get(where.storeId)} : null),
    upsert: m.write.mockImplementation(async ({where,create}: {where: {storeId:string};create:{customerBookingLeadMinutes:number}}) => {m.configs.set(where.storeId,create.customerBookingLeadMinutes);}),
  }, $queryRaw: vi.fn(async () => [{id:"isolated"}]) };
  return { prisma: {...db, $transaction: async (fn: (tx: typeof db) => unknown) => fn(db)} };
});
import { saveSteamBookingCutoff } from "@/server/services/steam-booking-cutoff-save";
import { readSteamBookingLeadMinutes, steamStoreBookingTimeLeft } from "@/server/services/steam-booking-cutoff";
const input = (storeId: string, minutes: number, previous = 30) => ({expectedStoreId:storeId,values:{minutes},expectedRevision:String(previous),requestKey:"d6c0f5e9-e640-40cf-8ed7-84fcd950f821"});
beforeEach(() => {m.configs.clear();m.write.mockClear();m.permission.mockResolvedValue({role:"MANAGER"});m.store.mockResolvedValue("a");m.industry.mockResolvedValue("steamfoot");});
it("defaults missing shops to 30 and keeps two shops independent after save and retry", async () => {
  expect(await readSteamBookingLeadMinutes("a")).toBe(30);
  expect(await saveSteamBookingCutoff(input("a",60))).toMatchObject({success:true,data:{values:{minutes:60}}});
  expect(await readSteamBookingLeadMinutes("b")).toBe(30);
  m.store.mockResolvedValue("b");
  expect(await saveSteamBookingCutoff(input("b",15))).toMatchObject({success:true});
  expect(await saveSteamBookingCutoff(input("b",15))).toMatchObject({success:true});
  expect(m.write).toHaveBeenCalledTimes(2);
  expect(await readSteamBookingLeadMinutes("a")).toBe(60);
  const now = Date.parse("2026-11-29T01:00:00Z");
  expect(await steamStoreBookingTimeLeft("a","2026-11-29","10:00",undefined,now)).toBe(0);
  expect(await steamStoreBookingTimeLeft("a","2026-11-29","10:00",undefined,now+1)).toBe(-1);
  expect(await steamStoreBookingTimeLeft("b","2026-11-29","10:00",undefined,now+1)).toBe(45*60_000-1);
});
it("rejects a stale revision without changing the store", async () => {
  m.configs.set("a",60);
  expect(await saveSteamBookingCutoff(input("a",15))).toMatchObject({success:false});
  expect(m.configs.get("a")).toBe(60);expect(m.write).not.toHaveBeenCalled();
});
it("rejects cross-store input before any write", async () => {
  expect(await saveSteamBookingCutoff(input("b",15))).toMatchObject({success:false});expect(m.write).not.toHaveBeenCalled();
});
it.each([-1,1.5,43201])("rejects invalid minutes %i", async minutes => {
  expect(await saveSteamBookingCutoff(input("a",minutes))).toMatchObject({success:false});expect(m.write).not.toHaveBeenCalled();
});
it("uses the store settings permission and rejects unauthorized callers", async () => {
  m.permission.mockRejectedValue(new Error("denied"));
  expect(await saveSteamBookingCutoff(input("a",60))).toMatchObject({success:false});
  expect(m.permission).toHaveBeenCalledWith("business_hours.manage");expect(m.write).not.toHaveBeenCalled();
});
it("rejects another module", async () => {
  m.industry.mockResolvedValue("course");
  expect(await saveSteamBookingCutoff(input("a",60))).toMatchObject({success:false});expect(m.write).not.toHaveBeenCalled();
});
