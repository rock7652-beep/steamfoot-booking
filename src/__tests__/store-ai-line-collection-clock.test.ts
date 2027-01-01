import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { collectStoreAiLineText } from "@/server/services/store-ai-line-text-batch";
vi.mock("@/server/services/store-ai-trial", () => ({STORE_AI_TRIAL_MESSAGE_MAX:1000}));
vi.mock("node:timers/promises", () => ({setTimeout:(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))}));
beforeEach(()=>{vi.useFakeTimers({now:0});});
afterEach(()=>{vi.useRealTimers();});
function collector() {
  const rows = new Map();
  const tx = { $executeRaw:async()=>1, storeAiConversation:{
    findUnique: async ({where}:{where:{scopeKey:string}})=>structuredClone(rows.get(where.scopeKey)),
    upsert: async ({where,create}:{where:{scopeKey:string};create:unknown})=>rows.set(where.scopeKey,structuredClone(create)),
  }};
  const db = {$transaction:(fn:(t:typeof tx)=>Promise<unknown>)=>fn(tx)};
  return (id:string, key="one", at=Date.now()) => collectStoreAiLineText(db as never,"store",key,
    {text:id,eventId:id,occurredAt:at}).then(text=>text===null?null:[Date.now(),text]);
}
it.each([
  {arrivals:[0,600,1200], expected:[[3200,"0\n1\n2"]]},
  {arrivals:[0,2300],expected:[[2000,"0"],[4300,"1"]]},
  {arrivals:[0,2800],expected:[[2000,"0"],[4800,"1"]]},
  {arrivals:[0,1000,2000,3000,4500],expected:[[4000,"0\n1\n2\n3"],[6500,"4"]]},
])("collects once per quiet window at $arrivals",async({arrivals,expected})=>{
  const send=collector(),jobs=[];
  for(const [i,at] of arrivals.entries()){
    await vi.advanceTimersByTimeAsync(at-Date.now());
    jobs.push(send(String(i)));
  }
  await vi.runAllTimersAsync();
  expect((await Promise.all(jobs)).filter(Boolean)).toEqual(expected);
});
it("keeps scopes separate and sorts by event time without extending the window for a duplicate",async()=>{
  const send=collector(),a=send("later","one",3),b=send("later","two",3);
  await vi.advanceTimersByTimeAsync(100);
  const c=send("early","one",1);
  await vi.advanceTimersByTimeAsync(500);
  expect(await send("early","one",1)).toBeNull();
  await vi.runAllTimersAsync();
  expect(await Promise.all([a,b,c])).toEqual([null,[2000,"later"],[2100,"early\nlater"]]);
});
