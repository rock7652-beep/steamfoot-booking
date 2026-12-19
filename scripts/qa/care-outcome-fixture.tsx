import {createRoot} from 'react-dom/client';
import {CareOutcomeSection} from '../../src/app/(dashboard)/dashboard/reports/care-outcome-section';
import type {CareOutcomeCounts,CareOutcomeSummary} from '../../src/lib/care-outcomes';
const c=(customers:number,selfBooked:number,staffBooked:number,visited:number,repurchased:number):CareOutcomeCounts=>({customers,selfBooked,staffBooked,rebooked:selfBooked+staffBooked,visited,repurchased});
const z=c(0,0,0,0,0);
const large:CareOutcomeSummary={total:30,observing:4,bySource:{auto:c(21,15,2,15,6),manual:c(3,1,1,2,1),ai:c(2,2,0,1,0)},all:c(26,18,3,18,7),comparison:{counts:c(41,15,3,17,4),carePriorVisits:6.0,comparisonPriorVisits:4.1,status:'different'}};
const shown:CareOutcomeSummary={...large,comparison:{...large.comparison!,comparisonPriorVisits:5.6,status:'shown'}};
const small:CareOutcomeSummary={total:6,observing:1,bySource:{auto:c(5,3,0,4,3),manual:z,ai:z},all:c(5,3,0,4,3),comparison:{counts:c(7,2,0,2,0),carePriorVisits:3,comparisonPriorVisits:3,status:'small'}};
const observing:CareOutcomeSummary={total:9,observing:9,bySource:{auto:z,manual:z,ai:z},all:z,comparison:null};
const report="📊 AI 數位店長日報｜12/14（一）\n\n■ 昨日營運（12/13）\n營收 NT$8,600｜服務 9 人次\n\n■ 今日營運（12/14）\n預約 6 筆（7 人）\n\n■ 優先待辦\n目前無待處理事項\n\n■ 顧客關懷\n待關懷 9 位｜好久不見 5、取消後未再預約 3\n另 2 位近 7 天已收到自動通知，暫不列入（已發送不等於已完成關懷）\n→ 至「顧客經營」查看名單，聯繫後按「關懷」記錄結果\n關懷成果｜上週滿 30 天 8 位：自行預約 4・店長代約 2・回店 5・確認收款續購 2（關懷後的行為，不代表關懷造成）\n關懷來源｜自動通知 6・人工關懷 2\n💡 部分顧客收不到 LINE 關懷｜近 30 天 6 位（未綁定 2、需重新綁定 4）\n→ 顧客到店時邀請綁定本店 LINE，名單在「會員綁定狀態」；店長無法代替顧客綁定\n\n前往顧客經營：https://www.steamfoot.com/s/nuan/admin/dashboard/growth\n前往會員綁定狀態：https://www.steamfoot.com/s/nuan/admin/dashboard/customers/central-binding";
const sections={large,shown,small,observing,error:null} as const;
const v=location.search.slice(1) as keyof typeof sections|'report';
createRoot(document.getElementById('root')!).render(v==='report'
 ?<main className="mx-auto max-w-sm p-3" aria-label="日報"><div className="rounded-2xl bg-green-50 p-3 text-sm whitespace-pre-wrap break-words">{report}</div></main>
 :<main style={{padding:16,marginLeft:innerWidth>900?240:0}} className="min-w-0"><div className="space-y-3"><section className="rounded-xl border bg-white p-3 text-sm"><h2 className="font-semibold">顧客回流</h2><p>（既有區塊）</p></section><CareOutcomeSection summary={v in sections?sections[v as keyof typeof sections]:large}/></div></main>);
