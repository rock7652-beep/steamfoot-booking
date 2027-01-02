import {it,expect,vi,afterEach} from "vitest";
import {GET} from "@/app/api/cron/operation-audit-retry/route";
const {audit,collect,expiry}=vi.hoisted(()=>({audit:vi.fn(),collect:vi.fn(),expiry:vi.fn()}));
const beat=vi.hoisted(()=>vi.fn());
vi.mock("server-only",()=>({}));
vi.mock("@/lib/db",()=>({prisma:{$executeRaw:beat}}));
vi.mock("@/server/services/ops-incident",()=>({collectOps:collect}));
vi.mock("@/server/services/feature-expiry",()=>({runFeatureExpiry:expiry}));
vi.mock("@/server/services/operation-audit-outbox",()=>({deliverOperationAudits:audit}));
afterEach(()=>{vi.unstubAllEnvs();vi.clearAllMocks();});
const request=new Request("http://localhost",{headers:{authorization:"Bearer test"}});
it("never collects from preview or unauthorized requests",async()=>{
 vi.stubEnv("CRON_SECRET","test").stubEnv("VERCEL_ENV","preview");
 expect((await GET(request)).status).toBe(403);
 expect((await GET(new Request(request.url))).status).toBe(401);
 expect(collect).not.toHaveBeenCalled();
 expect(audit).not.toHaveBeenCalled();
 expect(expiry).not.toHaveBeenCalled();
 expect(beat).not.toHaveBeenCalled();
});
it("preserves audit delivery and redacts journal failures",async()=>{
 vi.stubEnv("CRON_SECRET","test").stubEnv("VERCEL_ENV","production");
 audit.mockResolvedValue({sent:1});
 collect.mockRejectedValueOnce(Error("private"));
 const response=await GET(request);
 expect(response.status).toBe(500);
 expect(await response.text()).not.toContain("private");
 expect(audit).toHaveBeenCalledTimes(1);
 expect(await (await GET(request)).json()).toEqual({sent:1});
 expect(collect).toHaveBeenCalledTimes(2);
 // One failed run and one good run were recorded, so a silent or failing collector is visible; the expiry check beats twice.
 expect(beat).toHaveBeenCalledTimes(4);
});
it("a failing expiry check is its own failed run and never stops the collector",async()=>{
 vi.stubEnv("CRON_SECRET","test").stubEnv("VERCEL_ENV","production");
 audit.mockResolvedValue({sent:0});collect.mockResolvedValue(0);
 expiry.mockRejectedValueOnce(Error("private"));
 expect((await GET(request)).status).toBe(200);
 const jobs=beat.mock.calls.map(call=>call.slice(1).filter(v=>typeof v==="string"));
 expect(jobs.some(v=>v.includes("beat-fail:feature-expiry:")&&v.includes("FAILED"))).toBe(true);
 expect(jobs.some(v=>v.includes("beat:operation-audit-retry"))).toBe(true);
 expect(JSON.stringify(jobs)).not.toContain("private");
});
