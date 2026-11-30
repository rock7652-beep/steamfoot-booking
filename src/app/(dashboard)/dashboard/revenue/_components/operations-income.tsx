import {OperationsControls} from "@/components/operations/workspace-frame";
import { InstantFilterForm } from "@/components/instant-filter-form";
import { DataTable, type Column } from "@/components/desktop";
import { getCourseRevenueReport } from "@/server/queries/course-revenue-report";
import { readSteamfootIncome } from "@/server/queries/steamfoot-income";
import {OperationsReceiptSummary} from "@/components/operations/receipt-summary";
import { readBeautyRevenueBreakdown } from "@/server/beauty/revenue-breakdown";
import { BeautyRevenueBreakdownView } from "@/components/beauty/revenue-breakdown-view";
import { toLocalDateStr } from "@/lib/date-utils";
import { summarizeCourseTeachingIncome, UNASSIGNED_TEACHING_INCOME } from "@/lib/course-teaching-income";
import type { IndustryModuleId } from "@/lib/industry-modules";
import type { OperationsQuery } from "@/lib/operations-navigation";
const money=(value:number)=>`NT$ ${value.toLocaleString()}`;
export async function OperationsIncome({storeId,industry,query}:{storeId:string;industry:IndustryModuleId;query:OperationsQuery}) {
  const today=toLocalDateStr(),from=query.dateFrom??today.slice(0,7)+"-01",to=query.dateTo??today;
  const date=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
  if(!date(from)||!date(to)||from>to)return <p role="alert">請選擇有效的日期區間。</p>;
  if(industry==="beauty")return <BeautyRevenueBreakdownView data={await readBeautyRevenueBreakdown(storeId,{from,to,includeTechnicians:false})}/>;
  const filters={startDate:from,endDate:to,storeFilter:{storeId},dataScope:query.dataScope};
  const summary=industry==="course"?await getCourseRevenueReport(storeId,filters,{includeTeachingItems:true}):null;
  const steam=summary?null:await readSteamfootIncome(storeId,from,to);
  const teachingRows=summary?summarizeCourseTeachingIncome(summary.data,summary.teachingItems):[];
  const teachingOptions=[...new Map([...(summary?.teachingItems??[]), ...teachingRows].map(item=>[item.id,item])).values()]
    .sort((a,b)=>a.name.localeCompare(b.name,"zh-Hant"));
  const teachingItem=teachingOptions.find(item=>item.id===query.teachingItem)?.id??"";
  const courseRows=summary?.data.filter(r=>!teachingItem || (r.teachingItemId??UNASSIGNED_TEACHING_INCOME)===teachingItem)??[];
  const visibleTeachingRows=teachingRows.filter(row=>!teachingItem||row.id===teachingItem);
  const total=summary?{trial:courseRows.filter(r=>r.unit==="TRIAL"&&!r.refund).reduce((n,r)=>n+r.netAmount,0),single:courseRows.filter(r=>r.unit==="SINGLE"&&!r.refund).reduce((n,r)=>n+r.netAmount,0),plan:courseRows.filter(r=>r.unit!=="TRIAL"&&r.unit!=="SINGLE"&&!r.refund).reduce((n,r)=>n+r.netAmount,0),other:0,retail:undefined,otherIncome:undefined,manual:undefined,systemRefund:undefined,inventoryRefund:undefined,inventoryReversal:undefined,refund:visibleTeachingRows.reduce((n,r)=>n+r.refunds,0),net:visibleTeachingRows.reduce((n,r)=>n+r.net,0)}:steam!;
  const rows=[{id:"trial",name:"體驗",amount:total.trial},{id:"single",name:"單次",amount:total.single},{id:"plan",name:"方案／課程",amount:total.plan},{id:"other",name:summary?"其他":"補差額",amount:total.other},...(total.retail!==undefined?[{id:"retail",name:"零售收入",amount:total.retail},{id:"other-income",name:"其他收入",amount:total.otherIncome??0}]:[])];
  const columns:Column<typeof rows[number]>[]=[{key:"name",header:"收入分類",accessor:r=>r.name},{key:"amount",header:"收款金額（退款另列）",align:"right",accessor:r=>money(r.amount)}];
  const teachingColumns:Column<typeof teachingRows[number]>[]=[
    {key:"name",header:"教學項目",accessor:r=>r.name},
    {key:"received",header:"收款",align:"right",accessor:r=>money(r.received)},
    {key:"refunds",header:"退款／沖銷",align:"right",accessor:r=>money(r.refunds)},
    {key:"net",header:"淨收款",align:"right",accessor:r=>money(r.net)},
  ];
  return <section className="min-w-0 space-y-3">
    <OperationsControls><InstantFilterForm className="flex flex-wrap gap-3" preserveQuery={!!summary}><input type="hidden" name="area" value="income"/>{query.dataScope&&<input type="hidden" name="dataScope" value={query.dataScope}/>}
      <label>開始日期<input aria-label="分類開始日期" className="mt-1 block min-h-11 rounded-lg border px-3" type="date" name="dateFrom" defaultValue={from}/></label>
      <label>結束日期<input aria-label="分類結束日期" className="mt-1 block min-h-11 rounded-lg border px-3" type="date" name="dateTo" defaultValue={to}/></label>
      {summary&&<label className="min-w-0 max-w-full">教學項目<select aria-label="教學項目" className="mt-1 block min-h-11 w-full max-w-64 rounded-lg border bg-white px-3" name="teachingItem" defaultValue={teachingItem}>
        <option value="">全部教學項目</option>
        {teachingOptions.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}
    </InstantFilterForm></OperationsControls>

    <OperationsReceiptSummary refundLabel={summary?"退款":"退款／沖回"} gross={total.net+total.refund} refunds={total.refund} net={total.net}>{!summary&&<p>系統退款 {money(total.systemRefund??0)} · 進銷存退款 {money(total.inventoryRefund??0)} · 更正沖回 {money(total.inventoryReversal??0)}</p>}</OperationsReceiptSummary>
    {summary&&<section className="min-w-0 space-y-2" aria-label="各教學項目收款">
      <DataTable columns={teachingColumns} rows={visibleTeachingRows} rowKey={row=>row.id} className="[&_table]:min-w-[480px]" empty={<p role="status" className="p-4 text-sm text-earth-600">這段期間沒有符合條件的收款。</p>}/>
    </section>}
    <DataTable columns={columns} rows={rows} rowKey={row=>row.id}/>
  </section>;
}
