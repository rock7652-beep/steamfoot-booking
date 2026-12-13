import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { analysisComparisonRanges, analysisRetentionCohort, previousAnalysisRange, resolveAnalysisRange, isAnalysisDate, parseTaiwanDateToDbDate } from "@/lib/date-utils";
import { selectPeriodFacts } from "@/server/queries/analysis-period";
import { selectConversionCustomerIds } from "@/server/queries/conversion-metrics";

const date = parseTaiwanDateToDbDate;
describe("analysis ranges", () => {
  it("validates real dates and preserves cross-month selections", () => {
    expect(isAnalysisDate("2026-02-30")).toBe(false);
    expect(isAnalysisDate("2024-02-29")).toBe(true);
    expect(resolveAnalysisRange({ startDate: "2026-08-29", endDate: "2026-09-04" })).toEqual({ startDate: "2026-08-29", endDate: "2026-09-04", preset: "custom" });
  });
  it("matches elapsed days for a current week and keeps the complete preceding cohort", () => {
    const ranges = analysisComparisonRanges({ startDate: "2026-09-21", endDate: "2026-09-27" }, "week", "2026-09-26");
    expect(ranges.current.endDate).toBe("2026-09-26");
    expect(ranges.previous).toEqual({ startDate: "2026-09-14", endDate: "2026-09-19" });
    expect(ranges.previousFull.endDate).toBe("2026-09-20");
  });
  it("compares complete months to complete shorter months and custom ranges to equal days", () => {
    expect(previousAnalysisRange({ startDate: "2026-03-01", endDate: "2026-03-31" }, "month")).toEqual({ startDate: "2026-02-01", endDate: "2026-02-28" });
    expect(previousAnalysisRange({ startDate: "2026-01-01", endDate: "2026-01-07" }, "custom")).toEqual({ startDate: "2025-12-25", endDate: "2025-12-31" });
  });
  it("clamps leap-year comparison dates", () => {
    expect(analysisComparisonRanges({ startDate: "2024-02-29", endDate: "2024-02-29" }, "today", "2026-09-26").year).toEqual({ startDate: "2023-02-28", endDate: "2023-02-28" });
  });
});
describe("selected-period facts", () => {
  const range = { startDate: "2026-09-21", endDate: "2026-09-26" };
  const previous = { startDate: "2026-09-14", endDate: "2026-09-20" };
  const visits = [
    { customerId: "a", bookingDate: date("2026-09-22"), bookingType: "FIRST_TRIAL", people: 2, attendedPeople: 2 },
    { customerId: "a", bookingDate: date("2026-09-23"), bookingType: "PACKAGE_SESSION", people: 1 },
    { customerId: "b", bookingDate: date("2026-09-18"), bookingType: "FIRST_TRIAL", people: 1 },
    { customerId: "b", bookingDate: date("2026-09-25"), bookingType: "PACKAGE_SESSION", people: 1 },
    { customerId: "c", bookingDate: date("2026-09-10"), bookingType: "FIRST_TRIAL", people: 1 },
  ];
  const trials = visits.filter(v => v.bookingType === "FIRST_TRIAL");
  const first = new Map([ ["a", date("2026-09-22")], ["b", date("2026-09-18")], ["c", date("2026-09-10")] ]);
  const purchase = (id: string, day: string, status = "ACTIVE") => ({ customerId: id, transactionDate: new Date(`${day}T12:00:00+08:00`), customerPlanWallet: { status } });
  it("separates people, unique customers and groups, excluding the rest of the month", () => {
    const result = selectPeriodFacts(range, previous, visits, first, trials, []);
    expect(result.counts).toMatchObject({ uniqueVisitors: 2, newVisitors: 1, returningVisitors: 1, completedServices: 4, trialAttendees: 2, trialBookingGroups: 1, returnedCustomers: 1, unreturnedCustomers: 0 });
    expect([...result.segments["monthly-customers"]]).toEqual(["a", "b"]);
  });
  it("counts an unregistered companion as attendance without creating a customer cohort", () => {
    const pair = [
      { customerId: "a", bookingId: "pair", bookingDate: date("2026-09-22"), bookingType: "FIRST_TRIAL", people: 1 },
      { customerId: null, bookingId: "pair", bookingDate: date("2026-09-22"), bookingType: "FIRST_TRIAL", people: 1 },
    ];
    const result = selectPeriodFacts(range, previous, pair, first, pair, []);
    expect(result.counts).toMatchObject({ uniqueVisitors: 1, completedServices: 2, trialAttendees: 2, unidentifiedTrialVisits: 1, trialBookingGroups: 1 });
    expect([...result.segments["monthly-trial"]]).toEqual(["a"]);
    expect([...result.segments["monthly-unconverted"]]).toEqual(["a"]);
  });
  it("keeps direct openings and non-trial renewals in separate lists without inflating trial conversion", () => {
    const result = selectPeriodFacts(range, previous, visits, first, trials, [
      purchase("old", "2026-08-10"),
      purchase("old", "2026-09-22"),
      purchase("old", "2026-09-23"),
      purchase("a", "2026-09-22"),
      purchase("direct", "2026-09-26"),
      purchase("outside", "2026-09-27"),
    ]);
    expect(result.counts).toMatchObject({
      convertedCustomers: 2, renewedCustomers: 1, cohortConvertedCustomers: 1,
      trialCustomers: 1, conversionRate: 100,
    });
    expect([...result.segments["monthly-converted"]].sort()).toEqual(["a", "direct"]);
    expect([...result.segments["monthly-renewed"]]).toEqual(["old"]);
  });
  it("distinguishes new conversion, tracked conversion and renewal and ignores cancelled wallets", () => {
    const purchases = [purchase("a", "2026-09-22"), purchase("a", "2026-09-24"), purchase("b", "2026-09-25"), purchase("c", "2026-09-24", "CANCELLED")];
    const result = selectPeriodFacts(range, previous, visits, first, trials, purchases);
    expect(result.counts).toMatchObject({ currentTrialConversions: 1, trackedConversions: 1, trialCustomers: 1, convertedCustomers: 2, renewedCustomers: 1, conversionRate: 100, unconvertedCustomers: 0 });
    expect(result.segments["monthly-converted"].size).toBe(result.counts.convertedCustomers);
    expect([...result.segments["monthly-renewed"]]).toEqual(["a"]);
  });
  it("updates the original trial cohort when a purchase happens later, without moving the payment date", () => {
    const result = selectConversionCustomerIds("2026-09", trials, [purchase("a", "2026-09-27")], range);
    expect(result.convertedCustomerIds.size).toBe(0);
    expect(result.unconvertedCustomerIds.has("a")).toBe(false);
  });
  it("uses Taiwan paid date at midnight and rejects renewal before the selected range", () => {
    const result = selectConversionCustomerIds("2026-09", trials, [purchase("b", "2026-09-20"), purchase("b", "2026-09-25"), { ...purchase("a", "2026-09-22"), paidAt: new Date("2026-09-26T16:00:00Z") }], range);
    expect([...result.convertedCustomerIds]).toEqual([]);
  });
});


describe("calendar-month retention cohort", () => {
  it("uses all of September for both October month-to-date and custom dates", () => {
    const month = analysisComparisonRanges({ startDate: "2026-10-01", endDate: "2026-10-31" }, "month", "2026-10-11");
    const custom = analysisComparisonRanges({ startDate: "2026-10-01", endDate: "2026-10-11" }, "custom", "2026-10-11");
    expect(month.current).toEqual(custom.current);
    const cohort = analysisRetentionCohort(month.current);
    expect(cohort).toEqual({ startDate: "2026-09-01", endDate: "2026-09-30" });
    expect(analysisRetentionCohort(custom.current)).toEqual(cohort);
    const visits = [
      ["early", "2026-09-01"], ["late", "2026-09-30"], ["absent", "2026-09-10"],
      ["early", "2026-10-01"], ["early", "2026-10-05"], ["late", "2026-10-11"],
      ["absent", "2026-10-12"], ["new", "2026-10-11"],
    ].map(([customerId, day]) => ({ customerId, bookingDate: date(day), bookingType: "PACKAGE_SESSION", people: 1 }));
    const select = (range: typeof month.current) => selectPeriodFacts(range, analysisRetentionCohort(range), visits, new Map(), [], []);
    const result = select(month.current);
    expect(result.counts).toMatchObject({ returnedCustomers: 2, unreturnedCustomers: 1 });
    expect(result.counts.retentionRate).toBeCloseTo(200 / 3);
    expect([...result.segments["monthly-returned"]]).toEqual(["early", "late"]);
    expect(select(custom.current)).toEqual(result);
  });
  it("handles January, leap February, mid-month and cross-month selections", () => {
    expect(analysisRetentionCohort({ startDate: "2026-01-01", endDate: "2026-01-11" })).toEqual({ startDate: "2025-12-01", endDate: "2025-12-31" });
    expect(analysisRetentionCohort({ startDate: "2024-03-15", endDate: "2024-04-02" })).toEqual({ startDate: "2024-02-01", endDate: "2024-02-29" });
  });
});


describe("one-period conversion totals", () => {
 it("shows 3 trial people, 1 opening and 2/3 conversion even when one opening is next month", () => {
  const range={startDate:"2026-10-01",endDate:"2026-10-31"};
  const visits=["same-month","next-month","not-converted"].map(customerId=>({customerId,bookingDate:date("2026-10-25"),bookingType:"FIRST_TRIAL",people:1}));
  const purchases=[{customerId:"same-month",transactionDate:new Date("2026-10-28T04:00:00Z"),customerPlanWallet:{status:"ACTIVE"}},
   {customerId:"next-month",transactionDate:new Date("2026-11-04T04:00:00Z"),customerPlanWallet:{status:"ACTIVE"}},
   {customerId:"same-month",transactionDate:new Date("2026-11-05T04:00:00Z"),customerPlanWallet:{status:"ACTIVE"}}];
  const result=selectPeriodFacts(range,{startDate:"2026-09-01",endDate:"2026-09-30"},visits,new Map(),visits,purchases);
  expect(result.counts.trialCustomers).toBe(3);
  expect(result.counts.convertedCustomers).toBe(1);
  expect(result.counts.conversionRate).toBeCloseTo(200/3);
  expect(result.counts.renewedCustomers).toBe(0);
  expect([...result.segments["monthly-converted"]]).toEqual(["same-month"]);
  expect(result.segments["monthly-conversion-trial"].size).toBe(3);
  const november=selectPeriodFacts({startDate:"2026-11-01",endDate:"2026-11-14"},range,visits,new Map(),visits,purchases);
  expect(november.counts.convertedCustomers).toBe(1);
  expect(november.counts.renewedCustomers).toBe(1);
 });
});

it("counts two first payments and four renewals on Dec 13 while crediting the Dec 9 trial", () => {
  const day = (d: string) => ({ startDate: d, endDate: d });
  const trials = [{ customerId: "trial", bookingDate: date("2026-12-09"), bookingType: "FIRST_TRIAL", people: 1 }];
  const buy = (customerId: string, d: string) => ({
    customerId, transactionDate: new Date(d + "T10:30:00Z"), customerPlanWallet: { status: "ACTIVE" },
  });
  const returning = ["r1", "r2", "r3", "r4"];
  const payments = [
    ...returning.map(id => buy(id, "2026-11-02")),
    ...["direct", "trial", ...returning].map(id => buy(id, "2026-12-13")),
  ];
  const facts = (d: string) => selectPeriodFacts(day(d), day("2026-12-08"), trials, new Map(), trials, payments);
  const paid = facts("2026-12-13");
  expect(paid.counts).toMatchObject({ convertedCustomers: 2, renewedCustomers: 4, cohortConvertedCustomers: 0 });
  expect([...paid.segments["monthly-converted"]].sort()).toEqual(["direct", "trial"]);
  expect([...paid.segments["monthly-renewed"]].sort()).toEqual(returning);
  expect(facts("2026-12-09").counts).toMatchObject({ convertedCustomers: 0, cohortConvertedCustomers: 1, conversionRate: 100 });
});
