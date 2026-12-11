// E4 個人化回流預警：到店週期與列入門檻（純規則，不呼叫 AI）。
import { describe, expect, it } from "vitest";
import { addTaiwanDuration } from "@/lib/date-utils";
import { isReturnOverdue, returnCycle, RETURN_ALERT_MAX_DAYS, RETURN_OBSERVE_DAYS } from "@/lib/customer-return-cycle";

const TODAY = "2026-12-10";
/** offsets: 距今天數（正數 = 幾天前） */
const visits = (...daysAgo: number[]) => daysAgo.map((d) => addTaiwanDuration(TODAY, -d, "DAY"));

describe("returnCycle", () => {
  it("stable weekly regular: alert at twice the usual gap, floored at 14", () => {
    const c = returnCycle(visits(20, 27, 34, 41, 48), TODAY);
    expect(c).toMatchObject({ visits: 5, usualGapDays: 7, stable: true, alertAfterDays: 14 });
    expect(isReturnOverdue(c, 20)).toBe(true);
    expect(isReturnOverdue(c, 14)).toBe(false); // 「超過」門檻才列入
  });

  it("stable 10-day regular alerts at 20; 12-day at 24; long cycles cap at 30", () => {
    expect(returnCycle(visits(25, 35, 45, 55), TODAY).alertAfterDays).toBe(20);
    expect(returnCycle(visits(30, 42, 54, 66), TODAY).alertAfterDays).toBe(24);
    expect(returnCycle(visits(31, 51, 71, 91), TODAY)).toMatchObject({ usualGapDays: 20, stable: true, alertAfterDays: RETURN_ALERT_MAX_DAYS });
  });

  it("irregular visits keep the 30-day rule", () => {
    const c = returnCycle(visits(25, 28, 68, 73, 75), TODAY);
    expect(c.stable).toBe(false);
    expect(c.alertAfterDays).toBe(30);
    expect(isReturnOverdue(c, 25)).toBe(false);
    expect(isReturnOverdue(c, 31)).toBe(true);
  });

  it("new customers (under 3 visits) are never listed", () => {
    const c = returnCycle(visits(40, 47), TODAY);
    expect(c).toMatchObject({ visits: 2, usualGapDays: null, stable: false, alertAfterDays: 30 });
    expect(isReturnOverdue(c, 40)).toBe(false);
  });

  it("same-day duplicates count once; future dates are ignored", () => {
    const c = returnCycle([...visits(20, 20, 27, 34), addTaiwanDuration(TODAY, 3, "DAY")], TODAY);
    expect(c.visits).toBe(3);
    expect(c.usualGapDays).toBe(7);
  });

  it("only gaps within 180 days before the last visit shape the cycle", () => {
    // Old weekly habit, then two recent visits 25 days apart: one recent gap → not enough to be stable.
    const c = returnCycle(visits(20, 45, 250, 257, 264, 271), TODAY);
    expect(c.stable).toBe(false);
    expect(c.alertAfterDays).toBe(30);
  });

  it("a long absence before the window does not mark a renewed weekly habit unstable", () => {
    const c = returnCycle(visits(20, 27, 34, 250), TODAY);
    expect(c).toMatchObject({ visits: 4, usualGapDays: 7, stable: true, alertAfterDays: 14 });
  });

  it("uses at most the latest 8 gaps", () => {
    const old = [200, 230, 260, 290]; // 30-day gaps, older than the latest 8 weekly gaps
    const c = returnCycle(visits(20, 27, 34, 41, 48, 55, 62, 69, 76, ...old), TODAY);
    expect(c.usualGapDays).toBe(7);
    expect(c.stable).toBe(true);
  });

  it("stops listing after the 90-day observation range", () => {
    const c = returnCycle(visits(91, 98, 105, 112), TODAY);
    expect(isReturnOverdue(c, RETURN_OBSERVE_DAYS)).toBe(true);
    expect(isReturnOverdue(c, RETURN_OBSERVE_DAYS + 1)).toBe(false);
  });
});
