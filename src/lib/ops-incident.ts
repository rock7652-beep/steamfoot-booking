export const firstCase = {
  id:"OPS-1800", title:"固定課同步與連線逾時", repair:"58d6035c",
  status:"待確認恢復",
  // Matched against the verified 31 original UTC events, never a broad date range.
  originalTimes:[1798122351261,1798122351277,1798122351285,1798122351302,1798122351324,1798122354086,1798122356336,1798122374882,1798122375004,1798122377301,1798122379455,1798180459381,1798180464045,1798180605611,1798180607276,1798180607545,1798180610120,1798210118635,1798210123704,1798210143554,1798210158545,1798210158571,1798210158599,1798210158627,1798210163639,1798210199143,1798210297296,1798304445197,1798304446708,1798304446839,1798304449801],
  deployed:"2026-12-28T08:26:44.306Z", observations:31,
  signals:["POOL_WAIT","TX_EXPIRED","TX_LOST","READINESS_CHECK"],
  evidence:"12/24～12/27 共 31 筆，含連線等待 21、交易過期 3、交易失效 5、就緒檢查 2。兩筆就緒檢查的底層原因未確認。",
  deployment:"正式部署已核對。仍需確認同店實際展課成功、課次及名單完整，並核對同類錯誤是否復發。",
} as const;

export type OpsRow={cycle?:number;closed?:Date|null;verified?:Date|null;closures?:Date[]|null;source:string;code:string;scope:string;store:string|null;industry:string|null;recent?:Date[];count:number;first:Date;last:Date};
export const labels:Record<string,string>={
  RUN:"排程執行",CALENDAR:firstCase.title,POOL_WAIT:"等待連線逾時",TX_EXPIRED:"交易過期",TX_LOST:"交易失效",READINESS_CHECK:"固定課就緒檢查",
  STORE_MISSING:"店舖資訊",ENV_MISSING:"系統設定",EXTERNAL_API:"外部服務",FK_VIOLATION:"資料關聯",MISSING_FIELD:"資料欄位",UNIQUE_VIOLATION:"重複資料",
  DB_CONNECTION:"資料庫連線",AUTH:"登入驗證",PERMISSION:"權限檢查",UNKNOWN:"待分類",
  LINE_QUOTA:"LINE 每月額度已用完",FAILED:"執行失敗",ERROR:"服務錯誤",PARTIAL:"部分失敗",
  COMPLETED_WITH_ERRORS:"部分異常",STALE:"超過 30 分鐘未完成",
};
export function opsVisible(role:string,scope:string|null,storeView:boolean){
  return role==="ADMIN" && scope===null && !storeView;
}
export function classify(row:OpsRow){
  const candidate=!row.closed && row.source==="系統" && firstCase.signals.some(s=>s===row.code)
    && row.last.getTime()>=Date.parse(firstCase.deployed);
  const owner=row.code==="LINE_QUOTA"?"門市處理":"總部查核";
  const advice=owner==="門市處理"?"請店長核對 LINE 官方帳號額度。系統不購買額度或補發。":
    candidate?"核對 #1800 的門市及課表路徑。訊號相似，尚未確認復發。":
    row.source.startsWith("排程")?"核對主批次、備援和已送達紀錄，避免重複發送。":
    "核對來源紀錄、影響範圍與最近成功操作。未確認寫入結果前不要重送。";
  return {candidate,owner,advice};
}

export function incidentStatus(row:OpsRow){
 if(row.closed)return "已結案";
 if(row.verified)return "觀察中";
 if((row.cycle??1)>1)return "復發重開";
 return row.source===firstCase.id?firstCase.status:"處理中";
}
