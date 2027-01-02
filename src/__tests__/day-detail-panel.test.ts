// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import React, { act } from "react";
import { createRoot } from "react-dom/client";


vi.mock("@/components/customer-labels", () => ({ CustomerLabels: () => null, CustomerLabelFilter: () => null }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/bookings",
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) =>
    React.createElement("a", { href, ...props }, children),
  useLinkStatus: () => ({ pending: false }),
}));

vi.mock("@/app/(dashboard)/dashboard/_components/trial-booking-drawer", () => ({
  TrialBookingDrawer: () => null,
}));

vi.mock("@/app/(dashboard)/dashboard/bookings/steam-booking-drawer", () => ({SteamBookingDrawer: ({triggerLabel}: {triggerLabel:string}) => React.createElement("button", {}, triggerLabel)}));

import { DayDetailPanel, type DayBooking } from "@/app/(dashboard)/dashboard/bookings/day-detail-panel";

function textFromHtml(html: string) {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function booking(overrides: Partial<DayBooking>): DayBooking {
  return {
    id: "booking-1",
    slotTime: "11:00",
    people: 1,
    attendedPeople: null,
    isMakeup: false,
    isCheckedIn: false,
    bookingStatus: "PENDING",
    bookingType: "PACKAGE_SESSION",
    expectedAmount: null,
    trialDefaultPrice: null,
    collected: false,
    collectedAmount: null,
    deductedPlanNames: [],
    customer: {
      name: "陳沛妍",
      phone: "0912345678",
      serviceNote: null,
      assignedStaff: null,
      validPackageSessions: 5,
    },
    revenueStaff: null,
    serviceStaff: { id: "staff-1", displayName: "芊芊店長" },
    servicePlan: null,
    customerPlanWallet: null,
    ...overrides,
  };
}

describe("DayDetailPanel summary", () => {
  it("shows NO_SHOW people total instead of no-show booking count", () => {
    const html = renderToStaticMarkup(
      React.createElement(DayDetailPanel, {
        date: "2026-06-26",
        bookings: [booking({ bookingStatus: "NO_SHOW", people: 2 })],
        slots: [],
      }),
    );

    const text = textFromHtml(html);

    expect(text).toMatch(/未到人數\s+2/);
    expect(text).not.toMatch(/未到\s+1/);
  });

  it("counts partial attendance as attended and absent people", () => {
    const html = renderToStaticMarkup(
      React.createElement(DayDetailPanel, {
        date: "2026-06-26",
        bookings: [
          booking({
            bookingStatus: "COMPLETED",
            people: 2,
            attendedPeople: 1,
          }),
        ],
        slots: [],
      }),
    );
    const text = textFromHtml(html);
    expect(text).toMatch(/完成人數\s+1/);
    expect(text).toMatch(/未到人數\s+1/);
  });

  it("shows the plan recorded by the successful deduction", () => {
    const html = renderToStaticMarkup(
      React.createElement(DayDetailPanel, {
        date: "2026-06-26",
        bookings: [booking({
          bookingStatus: "COMPLETED",
          collected: true,
          deductedPlanNames: ["$299會員限定(250點)"],
        })],
        slots: [],
      }),
    );

    expect(textFromHtml(html)).toContain("已扣堂");
    expect(textFromHtml(html)).toContain("$299會員限定(250點)");
  });

  it("accepts cached rows created before deducted plan names existed", () => {
    expect(() => renderToStaticMarkup(
      React.createElement(DayDetailPanel, {
        date: "2026-06-26",
        bookings: [booking({ deductedPlanNames: undefined })],
        slots: [],
      }),
    )).not.toThrow();
  });
});
describe("trial service label", () => {
  it.each([null, { name: "體驗課" }])("uses the same service label with or without a linked name (%j)", (servicePlan) => {
    const text = textFromHtml(renderToStaticMarkup(
      React.createElement(DayDetailPanel, {
        date: "2026-09-11",
        bookings: [booking({ bookingType: "FIRST_TRIAL", servicePlan, expectedAmount: 499 })],
        slots: [],
      }),
    ));
    expect(text).toContain("體驗・未收");
    expect(text).not.toContain("方案：");
    expect(text).toContain("NT$499");
  });
});


describe("當日清單備註", () => {
  function renderNotes(notes: string | null, serviceNote: string | null) {
    const entry = booking({ notes });
    entry.customer.serviceNote = serviceNote;
    entry.customer.notes = "已停用的顧客資料備註";
    return renderToStaticMarkup(React.createElement(DayDetailPanel, {
      date: "2026-09-10", bookings: [entry], slots: [],
    }));
  }
  it("shows both sources in the shared session-first reminder summary", () => {
    const html = renderNotes("今天晚到", "怕冷");
    const text = textFromHtml(html);
    expect(text).toMatch(/本次\s*備註\s*：\s*今天晚到/);
    expect(text).toMatch(/平時\s*備註\s*：\s*怕冷/);
    expect(text.indexOf("本次")).toBeLessThan(text.indexOf("平時"));
    expect(text).not.toContain("已停用的顧客資料備註");
    expect(html).toContain('data-roster-reminders');
  });
  it.each([[null, null], ["  ", "  "]])("omits empty notes", (notes, serviceNote) => {
    const text = textFromHtml(renderNotes(notes, serviceNote));
    expect(text).not.toContain("本次：");
    expect(text).not.toContain("平時：");
  });
  it("shows a booking note even without a store note", () => {
    const text = textFromHtml(renderNotes("驗收完成扣堂test", null));
    expect(text).toMatch(/本次\s*備註\s*：\s*驗收完成扣堂test/);
    expect(text).not.toContain("平時：");
  });
});


describe("day booking contact actions", () => {
  it("opens a telephone link without opening details or completing the booking", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const onBookingClick = vi.fn();
    const onCompleteSingle = vi.fn();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => root.render(React.createElement(DayDetailPanel, {
        date: "2026-09-26", bookings: [booking({})], slots: [],
        onBookingClick, onCompleteSingle,
      })));
      const call = container.querySelector<HTMLAnchorElement>('a[href="tel:0912345678"]')!;
      expect(call).not.toBeNull();
      expect(call.closest("button")).toBeNull();
      expect(call.textContent).toContain("0912-345-678");
      expect(call.textContent).not.toContain("撥打");
      expect(container.textContent).not.toContain("複製");
      // Avoid launching a real dialer in the test environment.
      call.addEventListener("click", event => event.preventDefault());
      await act(async () => call.click());
      expect(onBookingClick).not.toHaveBeenCalled();
      expect(onCompleteSingle).not.toHaveBeenCalled();
      await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label^="查看 11:00"]')!.click());
      expect(onBookingClick).toHaveBeenCalledWith("booking-1");
      const complete = [...container.querySelectorAll("button")].find(b => b.textContent === "完成")!;
      await act(async () => complete.click());
      expect(onCompleteSingle).toHaveBeenCalledWith("booking-1");
    } finally {
      await act(async () => root.unmount());
      container.remove();
      vi.restoreAllMocks();
    }
  });

  it.each(["PENDING", "COMPLETED", "NO_SHOW"])("keeps phone visible for %s", (bookingStatus) => {
    const html = renderToStaticMarkup(React.createElement(DayDetailPanel, {
      date: "2026-09-26", bookings: [booking({ bookingStatus })], slots: [],
    }));
    expect(textFromHtml(html)).toContain("0912-345-678");
  });

  it("does not offer a call action when the phone is blank", () => {
    const row = booking({});
    row.customer.phone = "  ";
    const html = renderToStaticMarkup(React.createElement(DayDetailPanel, {
      date: "2026-09-26", bookings: [row], slots: [],
    }));
    expect(textFromHtml(html)).toContain("未留電話");
    expect(html).not.toContain("tel:");
  });
});


describe("per-booking save feedback", () => {
  it("shows pending confirmation without marking attendance complete or blocking another row", () => {
    const html = renderToStaticMarkup(React.createElement(DayDetailPanel, {
      date: "2026-09-27", slots: [],
      bookings: [booking({ id: "a" }), booking({ id: "b" })],
      actingIds: new Set(["a"]),
      actionStates: { a: { phase: "saving", message: "儲存中…" } },
      onCompleteSingle: () => {},
    }));
    const container = document.createElement("div"); container.innerHTML = html;
    const rows = container.querySelectorAll("li");
    expect(rows[0].textContent).toContain("正在確認預約狀態");
    expect(rows[0].querySelector("button:disabled")).not.toBeNull();
    expect(Array.from(rows[1].querySelectorAll("button")).find(button => button.textContent === "完成")?.disabled).toBe(false);
    expect(rows[0].textContent).not.toContain("已到店");
  });
  it("keeps an uncertain result visible as an alert", () => {
    const html = renderToStaticMarkup(React.createElement(DayDetailPanel, {
      date: "2026-09-27", slots: [], bookings: [booking({ id: "a" })],
      actionStates: { a: { phase: "unknown", message: "結果待確認" } },
      actingIds: new Set(["a"]), onCompleteSingle: () => {},
    }));
    const container = document.createElement("div"); container.innerHTML = html;
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("結果待確認");
  });
});

it("offers read-only recovery only after automatic confirmation is inconclusive", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  const onCheckAction = vi.fn();
  const onCompleteSingle = vi.fn();
  const props = { date: "2026-09-27", slots: [], bookings: [booking({ id: "a" })], actingIds: new Set(["a"]), onCheckAction, onCompleteSingle };
  try {
    await act(async () => root.render(React.createElement(DayDetailPanel, { ...props, actionStates: { a: { phase: "checking", message: "正在確認最新狀態…" } } })));
    expect(container.textContent).not.toContain("查看最新狀態");
    await act(async () => root.render(React.createElement(DayDetailPanel, { ...props, actionStates: { a: { phase: "unknown", message: "暫時無法確認" } } })));
    const check = [...container.querySelectorAll("button")].find(button => button.textContent === "查看最新狀態")!;
    expect(check.disabled).toBe(false);
    await act(async () => check.click());
    expect(onCheckAction).toHaveBeenCalledWith("a");
    expect(onCompleteSingle).not.toHaveBeenCalled();
    await act(async () => root.render(React.createElement(DayDetailPanel, { ...props, actingIds: new Set<string>(), actionStates: { a: { phase: "saved", message: "已確認最新狀態" } } })));
    expect(container.textContent).not.toContain("查看最新狀態");
  } finally { await act(async () => root.unmount()); }
});

it("offers restore in the completed row and disables it while saving", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  const restore = vi.fn();
  const render = (acting = false, readOnly = false) => root.render(React.createElement(DayDetailPanel, {
    date: "2026-06-26", bookings: [booking({ bookingStatus: "COMPLETED" })], slots: [],
    onRevertSingle: restore, actingIds: new Set(acting ? ["booking-1"] : []), readOnly,
  }));
  try {
    await act(async () => render());
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="還原 陳沛妍 的預約"]')!;
    act(() => button.click());
    expect(restore).toHaveBeenCalledExactlyOnceWith("booking-1");
    await act(async () => render(true));
    const saving = container.querySelector<HTMLButtonElement>('button[aria-label="還原 陳沛妍 的預約"]')!;
    expect(saving.disabled).toBe(true);
    await act(async () => render(false, true));
    expect(container.textContent).not.toContain("還原");
  } finally { await act(async () => root.unmount()); }
});


describe("batch selection mode", () => {
  it("hides checkboxes until batch mode and clears selection on exit", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement("div");
    const root = createRoot(container);
    const clear = vi.fn();
    try {
      await act(async () => root.render(React.createElement(DayDetailPanel, {
        date: "2026-09-26", bookings: [booking({})], slots: [],
        selectedIds: new Set<string>(), onToggleSelect: vi.fn(),
        onCompleteBatch: vi.fn(), onClearSelection: clear,
      })));
      expect(container.querySelector('input[type="checkbox"]')).toBeNull();
      const toggle = [...container.querySelectorAll("button")].find(b => b.textContent === "批次完成")!;
      await act(async () => toggle.click());
      expect(container.querySelector('input[type="checkbox"]')).not.toBeNull();
      await act(async () => toggle.click());
      expect(container.querySelector('input[type="checkbox"]')).toBeNull();
      expect(clear).toHaveBeenCalledTimes(2);
    } finally { await act(async () => root.unmount()); }
  });
});

describe("roster collection shortcut",()=>{
 it("opens collection without directly completing or submitting payment",async()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});const container=document.createElement("div");const root=createRoot(container);const open=vi.fn(),complete=vi.fn();
  try {
   await act(async()=>root.render(React.createElement(DayDetailPanel,{date:"2026-10-23",slots:[],bookings:[booking({bookingType:"FIRST_TRIAL",expectedAmount:499})],onBookingClick:open,onCompleteSingle:complete})));
   const button=container.querySelector<HTMLButtonElement>('button[aria-label="收款 陳沛妍 的預約"]')!;expect(button.textContent).toBe("收款");
   await act(async()=>button.click());expect(open).toHaveBeenCalledWith("booking-1","collect");expect(complete).not.toHaveBeenCalled();
   open.mockClear();await act(async()=>container.querySelector<HTMLButtonElement>('button[aria-label="收款並完成 陳沛妍 的預約"]')!.click());expect(open).toHaveBeenCalledWith("booking-1","collect");expect(complete).not.toHaveBeenCalled();
  } finally {await act(async()=>root.unmount());}
 });
 it.each([
  {bookingType:"FIRST_TRIAL",collected:true},
  {bookingType:"SINGLE",bookingStatus:"COMPLETED"},
  {bookingType:"FIRST_TRIAL",bookingStatus:"CANCELED"},
  {bookingType:"FIRST_TRIAL",bookingStatus:"NO_SHOW"},
  {bookingType:"PACKAGE_SESSION"},
 ])("omits collection for ineligible rows %j",overrides=>{
  const html=renderToStaticMarkup(React.createElement(DayDetailPanel,{date:"2026-10-23",slots:[],bookings:[booking(overrides)],onBookingClick:vi.fn()}));expect(html).not.toContain('aria-label="收款 陳沛妍');
 });
 it("hides collection in read-only views and disables it while saving",()=>{
  const props={date:"2026-10-23",slots:[],bookings:[booking({bookingType:"SINGLE"})],onBookingClick:vi.fn()};
  expect(renderToStaticMarkup(React.createElement(DayDetailPanel,{...props,readOnly:true}))).not.toContain('aria-label="收款 陳沛妍');
  const container=document.createElement("div");container.innerHTML=renderToStaticMarkup(React.createElement(DayDetailPanel,{...props,actingIds:new Set(["booking-1"])}));expect(container.querySelector<HTMLButtonElement>('button[aria-label="收款 陳沛妍 的預約"]')?.disabled).toBe(true);
 });
 it("keeps long plan names and cross-year expiry on separate wrapping lines",({ onTestFinished }) => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-15T04:00:00Z") });
  onTestFinished(() => { vi.useRealTimers(); });
  const row=booking({customerPlanWallet:{status:"ACTIVE",remainingSessions:8,expiryDate:new Date("2027-01-09T00:00:00Z"),plan:{name:"$299會員限定(1000點)"}}});
  const container=document.createElement("div");container.innerHTML=renderToStaticMarkup(React.createElement(DayDetailPanel,{date:"2026-10-23",slots:[],bookings:[row]}));
  const name=container.querySelector('[title="$299會員限定(1000點)"]')!;expect(name.parentElement?.className).toContain("flex-col");
  const expiry=name.nextElementSibling!;expect(expiry.textContent).toContain("2027/01/09 到期");expect(expiry.className).not.toContain("whitespace-nowrap");expect(expiry.className).toContain("overflow-wrap:anywhere");
 });
});


it('prepares a later booking on pointer, keyboard and touch intent without opening or writing',async()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});const host=document.createElement('div'),root=createRoot(host),prepare=vi.fn(),open=vi.fn(),complete=vi.fn();
 try{
  await act(async()=>root.render(React.createElement(DayDetailPanel,{date:'2026-11-13',slots:[],bookings:Array.from({length:6},(_,i)=>booking({id:'b'+i})),onBookingIntent:prepare,onBookingClick:open,onCompleteSingle:complete})));
  const later=host.querySelectorAll('li')[5];
  await act(async()=>later.dispatchEvent(new MouseEvent('pointerover',{bubbles:true})));
  await act(async()=>later.querySelector('button')!.dispatchEvent(new FocusEvent('focusin',{bubbles:true})));
  await act(async()=>later.dispatchEvent(new Event('touchstart',{bubbles:true})));
  expect(prepare.mock.calls).toEqual([['b5'],['b5'],['b5']]);expect(open).not.toHaveBeenCalled();expect(complete).not.toHaveBeenCalled();
 }finally{await act(async()=>root.unmount());}
});
