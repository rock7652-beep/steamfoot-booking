import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ permission: vi.fn(), manager: vi.fn(), transaction: vi.fn(), edit: vi.fn(), voidPurchase: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/permissions", () => ({ requireWritablePermission: m.permission }));
vi.mock("@/server/services/course-access", () => ({ courseManager: m.manager, courseTransaction: m.transaction }));
vi.mock("@/server/services/course-purchase-correction", () => ({ editCoursePurchaseInTransaction: m.edit, voidCoursePurchaseInTransaction: m.voidPurchase }));
import { revalidatePath } from "next/cache";
import { editCoursePurchase, voidCoursePurchase } from "@/server/actions/course-purchase-correction";

beforeEach(() => {
  vi.resetAllMocks();
  m.manager.mockResolvedValue({ storeId: "own-store", user: { id: "manager" } });
  m.transaction.mockImplementation(async (_store, work) => work("locked-tx"));
});
it.each(["edit", "void"] as const)("%s refreshes both transaction entrances and linked balances after commit", async kind => {
  const base = { purchaseId: "purchase", reason: "核對更正" };
  const result = kind === "edit"
    ? await editCoursePurchase({ ...base, note: "修正備註", revenueStaffId: null })
    : await voidCoursePurchase(base);
  expect(result).toMatchObject({ success: true });
  expect(m.permission).toHaveBeenCalledWith(kind === "edit" ? "transaction.create" : "transaction.void");
  expect(m.transaction).toHaveBeenCalledWith("own-store", expect.any(Function));
  for (const path of ["/dashboard", "/dashboard/revenue", "/dashboard/transactions", "/dashboard/cashbook", "/dashboard/cash-drawer", "/dashboard/courses", "/book"])
    expect(revalidatePath).toHaveBeenCalledWith(path);
});
it("does not invalidate pages after a failed correction", async () => {
  m.transaction.mockRejectedValueOnce(new Error("rollback"));
  expect(await voidCoursePurchase({ purchaseId: "purchase", reason: "核對更正" })).toMatchObject({ success: false });
  expect(revalidatePath).not.toHaveBeenCalled();
});

it.each([undefined,"","   "])("allows an optional cancellation reason: %j", async reason => {
  expect(await voidCoursePurchase({ purchaseId: "purchase", ...(reason === undefined ? {} : { reason }) })).toMatchObject({success:true});
  expect(m.voidPurchase).toHaveBeenCalledWith("locked-tx", {storeId:"own-store",userId:"manager"}, {purchaseId:"purchase",reason:""});
});
it("keeps the reason required for metadata corrections",async()=>{
  expect(await editCoursePurchase({purchaseId:"purchase",note:"備註",revenueStaffId:null})).toMatchObject({success:false});
  expect(m.edit).not.toHaveBeenCalled();
});

it('requires the existing sensitive transaction permission before correcting an amount',async()=>{
 m.permission.mockImplementation(async permission=>{if(permission==='transaction.void')throw Error('尚未授權更正金額');});
 const result=await editCoursePurchase({purchaseId:'order',reason:'輸入錯誤',note:'',revenueStaffId:null,price:7000,expectedPrice:8000});
 expect(result.success).toBe(false);
 expect(m.transaction).not.toHaveBeenCalled();
 expect(m.edit).not.toHaveBeenCalled();
});
it('passes the original amount and selected receipt into the same locked correction',async()=>{
 const result=await editCoursePurchase({purchaseId:'order',reason:'輸入錯誤',note:'',revenueStaffId:null,price:7000,expectedPrice:8000,receiptId:'receipt'});
 expect(result.success).toBe(true);
 expect(m.permission).toHaveBeenCalledWith('transaction.void');
 expect(m.edit).toHaveBeenCalledWith('locked-tx',{storeId:'own-store',userId:'manager'},expect.objectContaining({price:7000,expectedPrice:8000,receiptId:'receipt'}));
});
