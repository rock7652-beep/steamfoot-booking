import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { claimLineText, collectStoreAiLineText, currentLineText } from "@/server/services/store-ai-line-text-batch";
vi.mock("@/server/services/store-ai-trial", () => ({STORE_AI_TRIAL_MESSAGE_MAX:500}));
vi.mock("node:timers/promises", () => ({setTimeout:(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))}));
beforeEach(()=>{vi.useFakeTimers({now:0});});
afterEach(()=>{vi.useRealTimers();});
function collector() {
  const rows = new Map();
  const tx = { $executeRaw:async()=>1, storeAiConversation:{
    findUnique: async ({where}:{where:{scopeKey:string}})=>structuredClone(rows.get(where.scopeKey)),
    update: async ({where,data}:{where:{scopeKey:string};data:object})=>rows.set(where.scopeKey,{...rows.get(where.scopeKey),...structuredClone(data)}),
    upsert: async ({where,create}:{where:{scopeKey:string};create:unknown})=>rows.set(where.scopeKey,structuredClone(create)),
  }};
  const db = {...tx,$transaction:(fn:(t:typeof tx)=>Promise<unknown>)=>fn(tx)};
  const claim = (id:string,key="one") => claimLineText(tx as never,key,id);
  const current = (id:string) => currentLineText(db as never,"one",id);
  const send = (id:string, key="one", at=Date.now(), finish=true) => collectStoreAiLineText(db as never,"store",key,
    {text:id,eventId:id,occurredAt:at}).then(async text=>{
      if(text===null)return null;
      if(finish)expect(await claim(id,key)).toBe(true);
      return [Date.now(),...text];
    });
  return {send,claim,current,rows};
}
it.each([
  {arrivals:[0,600,1200], expected:[[2300,"0\n1\n2"]]},
  {arrivals:[0,2300],expected:[[1100,"0"],[3400,"1"]]},
  {arrivals:[0,2800],expected:[[1100,"0"],[3900,"1"]]},
  {arrivals:[0,1000,2000,3000,4500],expected:[[4000,"0\n1\n2\n3"],[5600,"4"]]},
])("collects once per quiet window at $arrivals",async({arrivals,expected})=>{
  const {send}=collector(),jobs=[];
  for(const [i,at] of arrivals.entries()){
    await vi.advanceTimersByTimeAsync(at-Date.now());
    jobs.push(send(String(i)));
  }
  await vi.runAllTimersAsync();
  expect((await Promise.all(jobs)).filter(Boolean)).toEqual(expected);
});
it("keeps scopes separate and sorts by event time without extending the window for a duplicate",async()=>{
  const {send}=collector(),a=send("later","one",3),b=send("later","two",3);
  await vi.advanceTimersByTimeAsync(100);
  const c=send("early","one",1);
  await vi.advanceTimersByTimeAsync(500);
  expect(await send("early","one",1)).toBeNull();
  await vi.runAllTimersAsync();
  expect(await Promise.all([a,b,c])).toEqual([null,[1100,"later"],[1200,"early\nlater"]]);
});

it("invalidates a read immediately, even before a correction finishes collecting",async()=>{
  const {send,claim,current,rows}=collector();
  const old=send("first","one",0,false);
  await vi.advanceTimersByTimeAsync(1100);
  expect(await old).toEqual([1100,"first"]);
  expect(await current("first")).toBe(true);
  expect(await send("first")).toBeNull();
  const next=send("change","one",1200,false);
  await vi.advanceTimersByTimeAsync(1);
  expect(await current("first")).toBe(false);
  expect(await claim("first")).toBe(false);
  await vi.runAllTimersAsync();
  expect(await next).toEqual([2200,"first\nchange"]);
  expect(await claim("change")).toBe(true);
  expect(await claim("change")).toBe(false);
  expect(rows.get("one").state.batches).toEqual([]);
});

it("does not replay a claimed operation or revive abandoned work",async()=>{
  const {send,claim}=collector();
  const first=send("operation","one",0,false);
  await vi.runAllTimersAsync();
  await first;
  expect(await claim("operation")).toBe(true);
  const second=send("new","one",1200,false);
  await vi.runAllTimersAsync();
  expect(await second).toEqual([2200,"new"]);
  await vi.advanceTimersByTimeAsync(31_000);
  const last=send("later");
  await vi.runAllTimersAsync();
  expect(await last).toEqual([34300,"later"]);
  expect(await claim("new")).toBe(false);
});

it("keeps long input as ordered user turns for one reply without lifting the message limit",async()=>{
  const {send,claim}=collector();
  const first="甲".repeat(500), second="乙".repeat(499);
  const a=send(first,"one",1,false);
  await vi.advanceTimersByTimeAsync(1100);
  expect(await a).toEqual([1100,first]);
  const b=send(second,"one",2,false);
  await vi.runAllTimersAsync();
  expect(await b).toEqual([2200,first,second]);
  expect(await claim(first)).toBe(false);
  expect(await claim(second)).toBe(true);
});
