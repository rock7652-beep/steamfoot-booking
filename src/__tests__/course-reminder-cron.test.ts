vi.mock("@/server/services/work-order-ready-notification", () => ({runWorkOrderReadyNotifications: async()=>{}}));
import { afterEach,beforeEach,expect,it,vi } from "vitest";
import { NextRequest } from "next/server";
const m=vi.hoisted(()=>({steam:vi.fn(),course:vi.fn(),finish:vi.fn(),gate:vi.fn(),quota:vi.fn()}));
vi.mock("@/server/services/line-quota-monitor",()=>({runLineQuotaMonitor:m.quota}));
vi.mock("@/server/reminder-engine",()=>({runReminders:m.steam}));
vi.mock("@/server/services/course-reminders",()=>({runCourseReminders:m.course}));
vi.mock("@/lib/db",()=>({prisma:{cronRunLog:{create:async()=>({id:"run"}),update:m.finish},errorLog:{deleteMany:async()=>({count:0})}}}));
vi.mock("@/server/queries/report-compute",()=>({computeStoreSummary:vi.fn(),computeRevenueByCategory:vi.fn()}));
vi.mock("@/server/queries/report-snapshot",()=>({upsertReportSnapshot:vi.fn()}));
vi.mock("@/lib/store",()=>({getAllActiveStoreIds:async()=>[]}));
vi.mock("@/server/services/plan-expiry-notifications",()=>({runPlanExpiryNotifications:async()=>({sent:0,skipped:0,failed:0})}));
vi.mock("@/server/actions/upgrade-request",()=>({processScheduledDowngrades:async()=>({processed:0,errors:[]}),processExpiredTrials:async()=>({processed:0,errors:[]})}));
vi.mock("@/server/reminder-cron-retry",async importOriginal=>({...await importOriginal<object>(),decideReminderRetry:m.gate}));
import {GET} from "@/app/api/cron/reminders/route";
import {GET as RETRY} from "@/app/api/cron/reminders-retry/route";
const request=()=>new NextRequest("https://example.test/api/cron/reminders",{headers:{authorization:"Bearer test-secret"}});
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv("CRON_SECRET","test-secret");m.quota.mockResolvedValue({checked:0,failed:0});m.steam.mockResolvedValue({total:0,sent:0,skipped:0,failed:0,details:[]});m.course.mockResolvedValue({total:2,sent:1,skipped:0,failed:1});m.gate.mockResolvedValue({action:"retry",reason:"PRIOR_FAILED",retryOf:"old"});});
afterEach(()=>vi.unstubAllEnvs());
it("reports individual course failure as PARTIAL with combined totals, preserving normal HTTP 200",async()=>{
 expect((await GET(request())).status).toBe(200);expect(m.finish).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({status:"PARTIAL",bookingsScanned:2,sent:1,failed:1})}));
});
it("course batch exception produces FAILED and HTTP 500, not an empty successful cron",async()=>{
 m.course.mockRejectedValue(new Error("DB unavailable"));expect((await GET(request())).status).toBe(500);expect(m.finish).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({status:"FAILED"})}));
});
it("retry runs the course engine and includes its totals",async()=>{
 expect((await RETRY(request())).status).toBe(200);expect(m.course).toHaveBeenCalledTimes(1);expect(m.finish).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({status:"PARTIAL",bookingsScanned:2})}));
});
it("rejects unauthenticated requests before either engine",async()=>{
 expect((await GET(new NextRequest("https://example.test"))).status).toBe(401);expect(m.course).not.toHaveBeenCalled();expect(m.steam).not.toHaveBeenCalled();expect(m.quota).not.toHaveBeenCalled();
});
it("module-gated course store skipped with a reason keeps the run OK (regression: 2026-10-25 FAILED streak)",async()=>{
 m.steam.mockResolvedValue({total:3,sent:3,skipped:0,failed:0,details:[]});
 m.course.mockResolvedValue({total:1,sent:1,skipped:0,failed:0,failedStores:0,stores:[{storeId:"store-gated",batch:"NEXT_DAY",status:"SKIPPED",reason:"未開通運動或音樂模組，略過課程提醒"},{storeId:"store-open",batch:"NEXT_DAY",status:"PROCESSED"}]});
 expect((await GET(request())).status).toBe(200);
 const data=m.finish.mock.calls[0][0].data;expect(data).toMatchObject({status:"OK",errorMessage:null,sent:4});
 expect(JSON.stringify(data.summary.courseReminders)).toContain("未開通運動或音樂模組");
});
it("one course store batch failure is PARTIAL with the per-store reason, not FAILED",async()=>{
 m.course.mockResolvedValue({total:1,sent:1,skipped:0,failed:0,failedStores:1,stores:[{storeId:"store-a",batch:"NEXT_DAY",status:"FAILED",reason:"course DB timeout"},{storeId:"store-b",batch:"NEXT_DAY",status:"PROCESSED"}]});
 expect((await GET(request())).status).toBe(200);
 expect(m.finish).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({status:"PARTIAL",errorMessage:"store-a(NEXT_DAY): course DB timeout"})}));
 m.finish.mockClear();
 expect((await RETRY(request())).status).toBe(200);
 expect(m.finish).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({status:"PARTIAL",errorMessage:"store-a(NEXT_DAY): course DB timeout"})}));
});

it("a retry caused only by a failed course store reruns the course engine, never the steamfoot engine",async()=>{
 m.gate.mockResolvedValue({action:"retry",reason:"PRIOR_COURSE_STORE_FAILED",retryOf:"old"});
 m.course.mockResolvedValue({total:1,sent:1,skipped:0,failed:0,failedStores:0,stores:[]});
 const res=await RETRY(new NextRequest("http://localhost/api/cron/reminders-retry",{headers:{authorization:"Bearer test-secret"}}));
 expect(res.status).toBe(200);
 expect(m.steam).not.toHaveBeenCalled();
 expect(m.course).toHaveBeenCalledTimes(1);
});
