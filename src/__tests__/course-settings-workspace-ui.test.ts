vi.mock("@/server/actions/subscription-referral",()=>({createMySubscriptionReferralCode:vi.fn()}));
// @vitest-environment jsdom
vi.mock("@/server/actions/course-store-notices",()=>({saveCourseOperationSwitch:vi.fn()}));
vi.mock("@/server/actions/course-teacher-changes",()=>({loadCourseTeacherChange:vi.fn(),loadCourseTeacherLeave:vi.fn(),changeCourseTeacherBooking:vi.fn()}));
import { act, createElement, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
vi.mock("@/components/customer-labels", () => ({ CustomerLabelsSettings: () => createElement("section", {"aria-label":"顧客標籤設定"}, "顧客標籤") }));
vi.mock("@/app/(dashboard)/dashboard/courses/course-waitlist-settings", () => ({ CourseWaitlistSettings: () => null }));
const m = vi.hoisted(() => ({ save: vi.fn(), selfBookingSave: vi.fn(), windowSave: vi.fn(), trialSave: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: m.refresh, push: vi.fn() }), usePathname: () => window.location.pathname, useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("@/server/actions/course-settings", () => ({ saveCourseSettingsSection: m.save, saveCourseSelfBookingSettings: m.selfBookingSave, saveMusicTrialFeeBasis:vi.fn() }));
vi.mock("@/components/app-link", () => ({ AppLink: ({ children, ...props }: ComponentProps<"a">) => createElement("a", props, children) }));
vi.mock("@/components/desktop", () => ({ InfoList: ({ items }: { items: { label: string; value: ReactNode }[] }) => createElement("dl", null, items.map(item => createElement("div", { key: item.label }, item.label, item.value))) }));
vi.mock("@/server/actions/shop", () => ({ updateTrialSettings: vi.fn(), updateDutyScheduling: vi.fn(), updateBookableUntilDate: vi.fn(), updateCustomerBookingWindow: vi.fn() }));
vi.mock("@/server/actions/course-booking-window", () => ({ saveCourseBookingWindow: m.windowSave }));
vi.mock("@/server/actions/course-trial", () => ({ saveCourseTrialSettings: m.trialSave }));
vi.mock("@/server/actions/course-store-notices",()=>({saveCourseOperationSwitch:vi.fn()}));
import { saveCourseOperationSwitch } from "@/server/actions/course-store-notices";
import {subscribeStoreProfileSaved} from "@/lib/store-profile-sync";
import { courseSettingsSectionRevision } from "@/lib/course-settings-sections";
import { CourseSettingsWorkspace } from "@/app/(dashboard)/dashboard/courses/settings-workspace";
import { FeaturePresentationProvider, type FeaturePresentationMap } from "@/components/feature-presentation";
import { FEATURES } from "@/lib/feature-flags";
let root: Root, host: HTMLDivElement;
const defaults: ComponentProps<typeof CourseSettingsWorkspace> = { storeId: "a", name: "A 店", planLabel: "專業版", address: "地址", mapUrl: "", lineOfficialUrl: "https://line.me/a", bankName: "銀行", bankCode: "123", bankAccountNumber: "0001234567", bookingLeadMinutes: 10, cancellationLeadMinutes: 30, canEdit: true, canPayment: true, canStaff: true, canPlans: true, canHours: true, canDutyManage: true, canTrial: true, canReminders: true, canCare: true, subscriptionSummary: "使用中 · 到期日 2026-12-31" };
async function render(props = defaults) { await act(async () => root.render(createElement(CourseSettingsWorkspace, props)));
 const active=[...host.querySelectorAll('section[aria-label]')].find(el=>!el.hasAttribute('hidden'));
 const row=active?.querySelector('section:has(h3)'); const button=[...row?.querySelectorAll('button')??[]].find(b=>b.textContent==='修改'); if(button) await act(async()=>button.click());
}
async function click(text: string) {
  const button = [...host.querySelectorAll("button")].find(node => node.textContent === text && !node.closest("[hidden]"));
  expect(button, text).toBeTruthy(); await act(async () => button!.click());
}
async function select(section: string) { await click(section); await render(); }
async function input(name: string, value: string) {
  let field = host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  if(field.closest('[hidden]')) { const row=field.closest('form')?.parentElement?.parentElement;const modify=[...row?.querySelectorAll('button')??[]].find(b=>b.textContent==='修改'); if(modify) await act(async()=>modify.click());field=host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!; }

  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })); });
}
async function submit() { await act(async () => [...host.querySelectorAll("form")].find(form => !form.closest("[hidden]"))!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); }
beforeEach(() => {
  vi.stubGlobal("fetch",async (_url:string,init:RequestInit)=>{const request=JSON.parse(String(init.body));if(_url.endsWith("/course/booking-window")){const result=await m.windowSave(request.values);return {json:async()=>result.success?{success:true,storeId:"a",data:{date:request.values.mode==="fixed"?request.values.date:null,days:request.values.days??14,opensAt:null}}:result};}const result=await (request.kind==="TRIAL"?m.trialSave:m.save)(request.values);return {json:async()=>result.success?{...result,storeId:"a",data:{values:request.values,revision:request.kind==="TRIAL"?JSON.stringify(request.values):courseSettingsSectionRevision(request.values)}}:result};});
  vi.resetAllMocks(); Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); window.scrollTo = vi.fn();
  window.history.replaceState(null, "", "/s/a/admin/dashboard/courses?view=settings&month=2026-09");
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); m.save.mockResolvedValue({ success: true });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove();vi.unstubAllGlobals(); });
const notificationEntries = [
  { title: "提醒管理", panel: "reminders", feature: FEATURES.LINE_REMINDER, permission: "canReminders" },
  { title: "推薦分享", panel: "referral", feature: FEATURES.REFERRAL_SHARE, permission: "canReferralShare" },
  { title: "LINE 自動回覆", panel: "butler", feature: FEATURES.DIGITAL_BUTLER, permission: "canDigitalButler" },
] as const;
const notificationProps = { ...defaults, canReminders: true, canReferralShare: true, canDigitalButler: true, canCare: false, canUnassignedPlans: false };
async function renderNotificationEntries(states: FeaturePresentationMap, props = notificationProps) {
  const providerProps = { states, children: createElement(CourseSettingsWorkspace, props) };
  await act(async () => root.render(createElement(FeaturePresentationProvider, providerProps)));
}
describe.each([false, true])("course notification three-state presentation (music=%s)", music => {
  it.each(["/s/a/admin", "/hq"])("keeps each state and the panel link in %s", async prefix => {
    window.history.replaceState(null, "", `${prefix}/dashboard/courses?view=settings&section=notifications`);
    for (const state of ["HIDDEN", "LOCKED", "ENABLED"] as const) {
      await renderNotificationEntries(Object.fromEntries(notificationEntries.map(entry => [entry.feature, state])), { ...notificationProps, music });
      const section = host.querySelector('section[aria-label="通知與顧客經營"]')!;
      for (const entry of notificationEntries) {
        const link = section.querySelector(`a[aria-label="開啟${entry.title}"]`);
        if (state === "ENABLED") {
          const url = new URL(link!.getAttribute("href")!, window.location.origin);
          expect(url.pathname).toBe(`${prefix}/dashboard/courses`);
          expect(url.searchParams.get("section")).toBe("notifications");
          expect(url.searchParams.get("panel")).toBe(entry.panel);
          if (entry.panel === "reminders") expect(url.searchParams.get("panelQuery")).toBe("tab=customer");
        } else {
          expect(link).toBeNull();
          if (state === "HIDDEN") expect(section.textContent).not.toContain(entry.title);
          else expect(section.textContent).toContain(`${entry.title}未開通`);
        }
      }
      expect(section.textContent?.includes("目前沒有可使用的通知設定")).toBe(state === "HIDDEN");
      if (state === "LOCKED") expect(section.textContent?.match(/未開通/g)).toHaveLength(3);
    }
  });
  it("resolves features independently and keeps a locked row out of the empty state", async () => {
    window.history.replaceState(null, "", "/s/a/admin/dashboard/courses?view=settings&section=notifications");
    await renderNotificationEntries({ [FEATURES.LINE_REMINDER]: "HIDDEN", [FEATURES.REFERRAL_SHARE]: "LOCKED", [FEATURES.DIGITAL_BUTLER]: "ENABLED" }, { ...notificationProps, music });
    const section = host.querySelector('section[aria-label="通知與顧客經營"]')!;
    expect(section.textContent).not.toContain("提醒管理");
    expect(section.textContent).toContain("推薦分享未開通");
    expect(section.querySelectorAll("a")).toHaveLength(1);
    expect(section.querySelector('a[aria-label="開啟LINE 自動回覆"]')).not.toBeNull();
    expect(section.textContent).not.toContain("目前沒有可使用的通知設定");
  });
  it.each(notificationEntries)("never grants $title without its destination permission", async entry => {
    window.history.replaceState(null, "", "/s/a/admin/dashboard/courses?view=settings&section=notifications");
    for (const state of ["LOCKED", "ENABLED"] as const) {
      await renderNotificationEntries(Object.fromEntries(notificationEntries.map(item => [item.feature, state])), { ...notificationProps, music, [entry.permission]: false });
      expect(host.querySelector('section[aria-label="通知與顧客經營"]')?.textContent).not.toContain(entry.title);
    }
  });
  it.each(notificationEntries)("does not mount a direct $panel editor when blocked or permission is withdrawn", async entry => {
    window.history.replaceState(null, "", `/s/a/admin/dashboard/courses?view=settings&section=notifications&panel=${entry.panel}`);
    const probe = vi.fn(() => createElement("div", { "data-editor-probe": entry.panel }, "編輯器"));
    const props = { ...notificationProps, music, panelContent: createElement(probe) };
    for (const state of ["HIDDEN", "LOCKED"] as const) {
      await renderNotificationEntries({ [entry.feature]: state }, props);
      expect(probe).not.toHaveBeenCalled();
      expect(document.querySelector('[data-course-settings-panel]')).toBeNull();
    }
    await renderNotificationEntries({ [entry.feature]: "ENABLED" }, props);
    expect(probe).toHaveBeenCalled();
    expect(document.querySelector('[data-editor-probe]')).not.toBeNull();
    await renderNotificationEntries({ [entry.feature]: "LOCKED" }, props);
    expect(document.querySelector('[data-editor-probe]')).toBeNull();
    await renderNotificationEntries({ [entry.feature]: "ENABLED" }, { ...props, [entry.permission]: false });
    expect(document.querySelector('[data-editor-probe]')).toBeNull();
  });
});
describe("five-section course settings", () => {
  it("shows one section at a time and retains store prefix and query parameters", async () => {
    await render(); expect(host.querySelectorAll("nav button")).toHaveLength(5); expect(host.querySelectorAll("section[hidden]")).toHaveLength(4);
    await select("營業與預約"); expect(window.location.pathname).toBe("/s/a/admin/dashboard/courses"); expect(window.location.search).toContain("month=2026-09"); expect(window.location.search).toContain("section=booking");
    expect(host.querySelector('a[href="/s/a/admin/dashboard/courses?view=settings&section=booking&panel=hours&panelQuery=tab%3Dweekly"]')).not.toBeNull();
    expect(host.querySelector('section[aria-label="營業與預約"]')?.hasAttribute("hidden")).toBe(false);
    expect(host.textContent).toContain("固定期課：未到仍扣堂，不提供補課券");
  });
  it("retains unsaved fields across category changes and failed saves", async () => {
    await render(); await input("name", "尚未儲存店名"); await select("收款與體驗");
    await select("店家資料未儲存"); expect((host.querySelector('input[name="name"]') as HTMLInputElement).value).toBe("尚未儲存店名");
    m.save.mockResolvedValueOnce({ success: false, error: "暫時失敗" }); await submit();
    expect(host.textContent).toContain("暫時失敗"); expect((host.querySelector('input[name="name"]') as HTMLInputElement).value).toBe("尚未儲存店名"); expect(m.refresh).not.toHaveBeenCalled();
    await submit(); expect(m.refresh).not.toHaveBeenCalled(); expect((host.querySelector('input[name="name"]') as HTMLInputElement).value).toBe("尚未儲存店名"); expect(host.textContent).toContain("已儲存");
  });
  it("discards only the selected section silently and preserves other drafts", async () => {
    await render(); await input("name", "店名草稿"); await select("收款與體驗"); await input("bankCode", "999"); await click("取消");
    expect(host.textContent).not.toContain("要捨棄本區修改嗎"); expect((host.querySelector('input[name="bankCode"]') as HTMLInputElement).value).toBe("123");
    await select("店家資料未儲存"); expect((host.querySelector('input[name="name"]') as HTMLInputElement).value).toBe("店名草稿");
  });
  it("sends only bank fields and blocks repeated submissions while saving", async () => {
    let finish!: (result: unknown) => void; m.save.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await render(); await select("收款與體驗"); await input("bankName", "新銀行"); await submit(); await submit();
    expect(m.save).toHaveBeenCalledExactlyOnceWith({ section: "payment", bankName: "新銀行", bankCode: "123", bankAccountNumber: "0001234567" }); expect(host.querySelector('form[aria-label="編輯銀行資訊"] fieldset')?.hasAttribute("disabled")).toBe(true);
    await act(async () => finish({ success: true })); expect(host.textContent).toContain("已儲存");
  });
  it("allows leaving a dirty settings section without a confirmation dialog", async () => {
    await render(); await input("name", "草稿"); await select("營業與預約");
    const outside = document.createElement("a"); outside.href = "/dashboard/revenue"; host.append(outside);
    let prevented=true;outside.addEventListener("click",event=>{prevented=event.defaultPrevented;event.preventDefault();});
    await act(async () => outside.click());
    expect(prevented).toBe(false);expect(document.querySelector('[role="dialog"]')).toBeNull();
    await select("店家資料未儲存"); expect((host.querySelector('input[name="name"]') as HTMLInputElement).value).toBe("草稿");
  });
  it("closes the leave notice by itself once the save in flight finishes", async () => {
    let finish!: (result: unknown) => void; m.save.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await render(); await input("name", "新店名"); await submit();
    const outside = document.createElement("a"); outside.href = "/dashboard"; host.append(outside);
    let prevented = false; const observe = (event: Event) => { prevented = event.defaultPrevented; event.preventDefault(); };
    window.addEventListener("click", observe);
    try {
      await act(async () => outside.click());
      expect(document.body.textContent).toContain("設定仍在儲存");
      await act(async () => finish({ success: true }));
      expect(document.body.textContent).not.toContain("設定仍在儲存"); expect(document.body.textContent).not.toContain("尚有未儲存的修改");
      await act(async () => outside.click()); expect(prevented).toBe(false);
    } finally { window.removeEventListener("click", observe); }
  });
  const operationRow = (title: string) => [...host.querySelectorAll("section:has(h3)")].find(node => node.querySelector("h3")?.textContent === title && !node.closest("[hidden]"))!;
  const press = async (row: Element, text: string) => { await act(async () => [...row.querySelectorAll("button")].find(node => node.textContent === text)!.click()); };
  it.each([true, false])("opens the row requested during a save only when that save succeeds (%s)", async success => {
    let finish!: (result: unknown) => void;
    vi.mocked(saveCourseOperationSwitch).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }) as never);
    await render(); await click("營業與預約"); await act(async () => root.render(createElement(CourseSettingsWorkspace, defaults)));
    const leave = operationRow("允許學員自行請假"), move = operationRow("允許學員自行改期");
    await press(leave, "修改"); await act(async () => leave.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click()); await press(leave, "儲存");
    await press(move, "修改"); expect(move.querySelector('input[type="checkbox"]')).toBeNull();
    await act(async () => finish(success ? { success: true, data: { enabled: false } } : { success: false, error: "暫時失敗" }));
    expect(!!move.querySelector('input[type="checkbox"]')).toBe(success); expect(!!leave.querySelector('input[type="checkbox"]')).toBe(!success);
    if (!success) expect(leave.textContent).toContain("暫時失敗");
  });
  it("hides unavailable features and shows real subscription summary without the mock plan center", async () => {
    await render({ ...defaults, canEdit: false, canPayment: false, canReminders: false, canCare: false, canTrial: false });
    expect(host.querySelector('button')?.textContent).toBe("店家資料"); expect(host.textContent).not.toContain("編輯店家資料"); expect(host.textContent).not.toContain("編輯銀行資訊");
    expect(host.querySelector('a[href$="panel=butler"]')).toBeNull(); expect(host.querySelector('a[href$="panel=referral"]')).toBeNull(); expect(host.querySelector('a[href$="/settings/plans"]')).toBeNull();
    expect(host.textContent).toContain("使用中 · 到期日 2026-12-31");
  });
  it("uses the mobile category selector and falls back safely for an unknown category", async () => {
    window.history.replaceState(null, "", "/s/a/admin/dashboard/courses?view=settings&section=unknown"); await render();
    const selector = host.querySelector("select")!; expect(selector.value).toBe("store");
    await act(async () => { selector.value = "subscription"; selector.dispatchEvent(new Event("change", { bubbles: true })); }); await render();
    expect(selector.value).toBe("subscription"); expect(host.querySelector('section[aria-label="系統方案與用量"]')?.hasAttribute("hidden")).toBe(false);
  });
  it("preserves failed input but allows a browser reload without a discard warning", async () => {
    m.save.mockResolvedValueOnce({success:false,error:"名稱重複，請修改"}); await render(); await input("name", "斷線草稿"); await submit();
    expect(host.textContent).toContain("名稱重複，請修改"); expect((host.querySelector('input[name="name"]') as HTMLInputElement).value).toBe("斷線草稿");
    const before = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(before); expect(before.defaultPrevented).toBe(false);
    await click("取消"); const after = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(after); expect(after.defaultPrevented).toBe(false);
  });
  it("shows enabled notification features at scoped destinations", async () => {
    await render({ ...defaults, canDigitalButler: true, canReferralShare: true });
    expect(host.querySelector('a[href="/s/a/admin/dashboard/courses?view=settings&section=notifications&panel=butler"]')).not.toBeNull(); expect(host.querySelector('a[href="/s/a/admin/dashboard/courses?view=settings&section=notifications&panel=referral"]')).not.toBeNull();
  });
  it("keeps only reminder management as the notification entry", async () => {
    await render({ ...defaults, canUnassignedPlans: true, canCare: false, canReminders: false });
    expect(host.querySelector('a[href="/s/a/admin/dashboard/courses?view=settings&section=notifications&panel=unassigned"]')).toBeNull(); expect(host.textContent).not.toContain("尚無方案顧客待辦"); expect(host.textContent).toContain("提醒管理");
  });
});

it("edits the booking window and retains drafts across sections without a reload warning", async () => {
 await render({...defaults, today:"2026-09-21", bookingWindowDays:14}); await click("營業與預約"); await render({...defaults, today:"2026-09-21", bookingWindowDays:14});
 const windowRow=[...host.querySelectorAll("h2")].find(heading=>heading.textContent==="預約開放期限")?.closest("section");
 expect(windowRow).toBeTruthy();
 const modify=[...windowRow!.querySelectorAll("button")].find(button=>button.textContent==="修改");
 expect(modify).toBeTruthy(); await act(async()=>modify!.click());
 const days=windowRow!.querySelector('select[aria-label="自動開放天數"]')!;
 await act(async()=>{(days as HTMLSelectElement).value="30";days.dispatchEvent(new Event("change",{bubbles:true}));});
 await click("店家資料"); await render({...defaults, today:"2026-09-21", bookingWindowDays:14}); const before=new Event("beforeunload",{cancelable:true}); window.dispatchEvent(before); expect(before.defaultPrevented).toBe(false);
 await click("營業與預約未儲存"); await render({...defaults, today:"2026-09-21", bookingWindowDays:14}); expect((days as HTMLSelectElement).value).toBe("30"); m.windowSave.mockResolvedValueOnce({success:true}); await click("儲存設定"); expect(m.windowSave).toHaveBeenCalledExactlyOnceWith({mode:"rolling",days:30}); expect(m.selfBookingSave).not.toHaveBeenCalled();
});
it("edits trial price directly, keeps failed drafts and restores without losing bank edits", async()=>{
 const props={...defaults,trialSettings:{trialEnabled:true,trialDefaultPrice:350,trialAllowPriceEdit:true,trialMinPrice:0,trialMaxPrice:1000}};
 await render(props); await select("收款與體驗"); await render(props); await input("bankCode","999");
 const trialRow=[...host.querySelectorAll("section")].find(el=>el.querySelector("h3")?.textContent==="體驗設定");
 if(trialRow?.querySelector("button")) await act(async()=>trialRow!.querySelector("button")!.click());
 const price=host.querySelector('form[aria-label="體驗設定"] input[type="number"]')!;
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(price,"400");price.dispatchEvent(new Event("input",{bubbles:true}));});
 m.trialSave.mockResolvedValueOnce({success:false,error:"未儲存"}); await act(async()=>host.querySelector('form[aria-label="體驗設定"]')!.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true})));
 expect((price as HTMLInputElement).value).toBe("400"); expect(m.trialSave).toHaveBeenCalledOnce(); await click("還原修改"); expect((price as HTMLInputElement).value).toBe("350"); expect((host.querySelector('input[name="bankCode"]') as HTMLInputElement).value).toBe("999");
});

it("converts hours without changing saved minutes on unit switches, validates and restores drafts", async () => {
  await render({ ...defaults, bookingLeadMinutes: 720 }); await select("營業與預約");
  const field = host.querySelector('input[name="bookingLeadMinutes"]') as HTMLInputElement;
  const unit = host.querySelector('select[aria-label="預約截止時間單位"]') as HTMLSelectElement;
  const changeUnit = async (value: string) => act(async () => { unit.value = value; unit.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(field.value).toBe("12"); expect(unit.value).toBe("60");
  await changeUnit("1"); expect(field.value).toBe("720"); expect(host.querySelector("nav")?.textContent).not.toContain("未儲存");
  await changeUnit("60"); await input("bookingLeadMinutes", "1.5"); await submit();
  expect(m.save).toHaveBeenLastCalledWith({ section: "booking", bookingLeadMinutes: 90, cancellationLeadMinutes: 30 });
  await input("bookingLeadMinutes", "0.01"); await submit(); expect(m.save).toHaveBeenCalledTimes(1); expect(field.validationMessage).toContain("整數分鐘");
  await click("取消"); expect(field.value).toBe("1.5"); expect(field.checkValidity()).toBe(true);
  await input("bookingLeadMinutes", ""); await submit(); expect(m.save).toHaveBeenCalledTimes(1);
  await input("bookingLeadMinutes", "0"); await submit(); expect(m.save).toHaveBeenLastCalledWith({ section: "booking", bookingLeadMinutes: 0, cancellationLeadMinutes: 30 });
});

it("keeps customer labels inside the customer settings category rather than above all settings",async()=>{
  await render();
  const labels=host.querySelector('[aria-label="顧客標籤設定"]')!;
  expect(labels.closest('section[aria-label="通知與顧客經營"]')).toBeTruthy();
  expect(labels.closest('[hidden]')).toBeTruthy();
  await select("通知與顧客經營");
  expect(labels.closest('[hidden]')).toBeNull();
  expect(host.querySelector('nav[aria-label="設定分類"]')?.textContent).not.toContain("顧客標籤設定");
});

it.each(["saved", "rejected", "uncertain", "sync-warning"] as const)("keeps the editor until a confirmed save and handles %s without a route refresh", async outcome => {
  let finish!: (result: unknown) => void;
  m.save.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await render(); await input("name", "確認後的新店名");
  const field = host.querySelector<HTMLInputElement>('input[name="name"]')!;
  await submit(); await submit();
  expect(field.closest("[hidden]")).toBeNull();
  expect(field.closest("fieldset")?.disabled).toBe(true);
  expect(m.save).toHaveBeenCalledTimes(1);
  await act(async () => finish(outcome === "rejected" ? {success:false,error:"驗證失敗"} : outcome === "uncertain" ? {success:false,uncertain:true,error:"結果待確認"} : {success:true,syncWarning:outcome === "sync-warning"}));
  expect(field.value).toBe("確認後的新店名");
  expect(!!field.closest("[hidden]")).toBe(outcome === "saved");
  expect(host.textContent).toContain(outcome === "rejected" ? "驗證失敗" : outcome === "uncertain" ? "尚未確認儲存結果" : outcome === "sync-warning" ? "其他頁面更新失敗" : "確認後的新店名");
  expect(m.refresh).not.toHaveBeenCalled();
});

it('uses the same store editor with the Beauty save endpoint and confirmed store scope',async()=>{
 window.history.replaceState(null,'','/s/a/admin/dashboard/beauty?tab=設定&section=store');
 const fetch=vi.fn(async (_url:string,init:RequestInit)=>{
  const body=JSON.parse(String(init.body));return {json:async()=>({success:true,storeId:'a',data:{values:body.values,revision:courseSettingsSectionRevision(body.values)}})};
 });vi.stubGlobal('fetch',fetch);
 await render({...defaults,moduleContent:{label:'美業模組',storeSavePath:'/api/beauty/settings/store',sections:{booking:createElement('p',null,'美業取消扣次規則')}}});
 await input('name','美業店家已確認的新名稱');await submit();
 expect(fetch).toHaveBeenCalledWith('/api/beauty/settings/store',expect.objectContaining({method:'POST'}));
 const body=JSON.parse(String(fetch.mock.calls[0][1].body));expect(body.expectedStoreId).toBe('a');expect(body.values.section).toBe('store');expect(body.values.name).toBe('美業店家已確認的新名稱');
 expect(host.textContent).toContain('美業店家已確認的新名稱');
});
it('mounts Beauty content in the original settings categories without Course rule editors',async()=>{
 window.history.replaceState(null,'','/s/a/admin/dashboard/beauty?tab=設定&section=commerce');
 const props={...defaults,moduleContent:{label:'美業模組',storeSavePath:'/api/beauty/settings/store',sections:{payment:createElement('p',null,'美業付款資料'),booking:createElement('p',null,'美業取消扣次規則')}}};
 await render(props);expect(host.querySelector('section[aria-label="收款與體驗"]')?.hasAttribute('hidden')).toBe(false);
 expect(host.textContent).not.toContain('允許學員自行請假');expect(host.textContent).toContain('美業付款資料');
 await click('營業與預約');expect(window.location.search).toContain('tab=');expect(new URLSearchParams(window.location.search).get('tab')).toBe('設定');
});

it("only publishes the saved store profile after confirmation, preserving the guide on failed saves",async()=>{
 const receive=vi.fn(),unsubscribe=subscribeStoreProfileSaved("a",receive);
 try{
  await render({...defaults,shopPhone:"測試電話"});await input("name","已設定店家");
  m.save.mockResolvedValueOnce({success:false,error:"儲存失敗"});await submit();expect(receive).not.toHaveBeenCalled();
  m.save.mockResolvedValueOnce({success:true});await submit();
  expect(receive).toHaveBeenCalledOnce();expect(receive).toHaveBeenCalledWith({name:"已設定店家",address:defaults.address,shopPhone:"測試電話"});
 }finally{unsubscribe();}
});

it("shows the server-supplied referral code in place without a navigation link",async()=>{
 window.history.replaceState(null,'','/s/a/admin/dashboard/courses?view=settings&section=subscription');
 await render({...defaults,subscriptionReferral:{storeId:'a',code:'SB-ABCDEFGH',available:true,readError:false,canCreate:true}});
 const section=host.querySelector('section[aria-label="系統方案與用量"]')!;
 expect(section.textContent).toContain('店家推薦碼');
 expect(section.textContent).toContain('SB-ABCDEFGH');expect(section.querySelector('a[href*="subscription-referrals"]')).toBeNull();expect(section.textContent).toContain('複製推薦碼');
 await render(defaults);expect(section.textContent).not.toContain('店家推薦碼');
 expect(m.save).not.toHaveBeenCalled();
});

it('shows the shared trial basis for fitness even when music is false',async()=>{
 window.history.replaceState(null,'','/s/a/admin/dashboard/courses?view=settings&section=payment');
 await render({...defaults,music:false,canTrialFee:true,trialFeeBasis:'REGULAR_PRICE'});
 const section=host.querySelector('section[aria-label="收款與體驗"]')!;
 expect(section.textContent).toContain('體驗拆帳基準');
 expect(section.textContent).toContain('依單次課原價');
 await render({...defaults,music:false,canTrialFee:false});
 expect(section.textContent).not.toContain('體驗拆帳基準');
});
