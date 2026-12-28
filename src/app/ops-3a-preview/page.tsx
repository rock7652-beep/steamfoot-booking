import {notFound} from "next/navigation";
import {OpsPanel} from "../(dashboard)/dashboard/system-status/ops-panel";
export const dynamic="force-dynamic";
export default function Preview(){
 if(process.env.VERCEL_ENV!=="preview"||process.env.VERCEL_GIT_COMMIT_REF!=="feat/ops-3a")notFound();
 const first=new Date("2026-12-24T08:00Z"),last=new Date("2026-12-27T09:00Z");
 const base={scope:"demo",source:"OPS-1800",code:"CALENDAR",count:31,first,last,store:"隔離測試店",industry:"運動舞蹈"};
 return <main className="mx-auto max-w-5xl p-4"><h1>隔離驗收 · 模擬資料</h1>
 <OpsPanel available rows={[{...base,verified:new Date("2026-12-28T10:00Z")},
 {...base,source:"操作稽核",industry:"音樂",code:"AUDIT",count:1},{...base,source:"LINE",code:"LINE_QUOTA",count:1},
 {...base,source:"AI 客服 · LINE",findings:["OPERATION_CLAIM","UNAPPROVED_PRICE"],industry:"美業",cycle:2,closures:[first],code:"ERROR",count:2},
 {...base,source:"排程 · reminders",recovered:true,code:"RUN",closed:last,closures:[last],count:1}]}/></main>;
}
