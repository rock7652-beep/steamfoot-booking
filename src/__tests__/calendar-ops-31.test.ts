import {expect,it,vi} from "vitest";
import {calendarIncident} from "@/lib/calendar-incident";
import {verifySportsPermanentReadiness} from "../../scripts/sports-permanent-readiness.mjs";
const save=vi.hoisted(()=>vi.fn().mockResolvedValue({}));
vi.mock("@/lib/db",()=>({prisma:{errorLog:{create:save}}}));
import {logError,categorizeError} from "@/lib/error-logger";

// 2026-12 Taipei, production ErrorLog joined to route logs. No actor or tenant IDs.
const incidents=[
  ["24T22:25:51","calendar-read","pool"],
  ["24T22:25:51","calendar-read","pool"],
  ["24T22:25:51","calendar-sync","pool"],
  ["24T22:25:51","calendar-read","pool"],
  ["24T22:25:51","calendar-read","pool"],
  ["24T22:25:54","session-detail","pool"],
  ["24T22:25:56","calendar-sync","expired"],
  ["24T22:26:14","customer-overview-read","pool"],
  ["24T22:26:15","customer-overview-read","pool"],
  ["24T22:26:17","session-detail","pool"],
  ["24T22:26:19","calendar-sync","lost"],
  ["25T14:34:19","calendar-sync","pool"],
  ["25T14:34:24","calendar-sync","expired"],
  ["25T14:36:45","calendar-sync","pool"],
  ["25T14:36:47","calendar-read","pool"],
  ["25T14:36:47","calendar-read","pool"],
  ["25T14:36:50","calendar-sync","lost"],
  ["25T22:48:38","calendar-read","pool"],
  ["25T22:48:43","calendar-sync","ready"],
  ["25T22:49:03","calendar-sync","lost"],
  ["25T22:49:18","calendar-read","pool"],
  ["25T22:49:18","calendar-read","pool"],
  ["25T22:49:18","calendar-read","pool"],
  ["25T22:49:18","calendar-read","pool"],
  ["25T22:49:23","calendar-sync","expired"],
  ["25T22:49:59","calendar-sync","ready"],
  ["25T22:51:37","calendar-sync","lost"],
  ["27T01:00:45","calendar-sync","pool"],
  ["27T01:00:46","calendar-read","pool"],
  ["27T01:00:46","calendar-read","pool"],
  ["27T01:00:49","calendar-sync","lost"],
] as const;
const cases={
  pool:["Timed out fetching a new connection from the connection pool. (Current connection pool timeout: 10, connection limit: 1)","POOL_WAIT"],
  expired:["Transaction API error: Transaction already closed: A query cannot be executed on an expired transaction.","TX_EXPIRED"],
  lost:["Transaction API error: Transaction not found. Transaction ID is invalid","TX_LOST"],
  ready:["運動固定課資料庫版本或權限尚未就緒。","READINESS_CHECK"],
};
it.each(incidents)("records %s %s %s without losing evidence",(_time,_route,kind)=>{
  const [message,incident]=cases[kind];
  const spy=vi.spyOn(console,"error").mockImplementation(()=>{});
  try{
    save.mockClear();
    logError({message,category:categorizeError(message),metadata:{stack:"trace"}});
    expect(save).toHaveBeenCalledExactlyOnceWith({data:expect.objectContaining({metadata:{stack:"trace",incident}})});
  }finally{spy.mockRestore();}
});
it("retains the 17 read and 14 sync observations",()=>{
  expect(incidents).toHaveLength(31);
  expect(incidents.filter(r=>r[1]==="calendar-sync")).toHaveLength(14);
  expect(incidents.filter(r=>r[1]!=="calendar-sync").every(r=>r[2]==="pool")).toBe(true);
  expect(calendarIncident("permission denied")).toBeUndefined();
});
it.each(["P2024","P2028"])("does not mask %s as a permissions failure",async code=>{
  const error=Object.assign(new Error("timeout"),{code});
  await expect(verifySportsPermanentReadiness(async()=>{throw error})).rejects.toBe(error);
});
