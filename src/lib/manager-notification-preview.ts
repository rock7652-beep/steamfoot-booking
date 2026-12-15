import {managerNotificationOptions} from "./manager-notification-preferences";
import { managerNotificationPresentation } from "./manager-notification-card";

/** Fictional samples only; never queries customers or sends notifications. */
export function managerNotificationPreviewSamples(course = false, beauty = false) {
  const link = (label: string) => `${label}：https://example.com/s/demo/admin/dashboard`;
  const sample = (key: string, label: string, body: string) => ({ key, label, ...managerNotificationPresentation(body) });
  return [
    sample("sameDay", "當日新預約", course
      ? `今日新增課程預約\n示範門市\n示範日期 14:00 瑜珈課\n上課者：示範學員\n預約人：示範學員\n${link("查看課程")}`
      : `🔔 今日新增預約\n示範門市\n顧客：示範顧客\n日期：示範日期\n時間：14:00\n人數：1 位\n${link("查看預約")}`),
    ...(!course ? [
      sample("trial", "新體驗預約", `🎉 新體驗預約\n姓名：示範顧客\n電話：示範電話\n日期：示範日期\n時間：14:00\n人數：2 位\n應收：NT$600\n來源：官網公開預約\n${link("查看預約")}`),
      sample("vip", "VIP 續購需求", `【蒸足 VIP 續購需求】\n分店：示範門市\n顧客：示範顧客\n電話：示範電話\n原方案：示範方案\n顧客已點選「了解蒸足 VIP 方案」，請主動聯絡並說明續購優惠。\nhttps://example.com/dashboard/customers/demo`),
    ] : []),
    sample("lead", "LINE 自動回覆新名單", `🙋 新詢問\n姓名：示範顧客\n電話：示範電話\n需求：了解服務\n來源：LINE\n店別：示範門市\n目前進度：已留下聯絡資料\n${link("查看名單")}`),
    sample("support", "要求真人客服", `🙋 顧客要求真人客服\n來源：LINE\n狀態：等待門市夥伴接手\n${link("前往後台接手")}`),
    ...(!course && !beauty ? [sample("supportRequest", "顧客需求（AI 轉達）", `顧客需求｜活動報名\n顧客：示範顧客（尚未綁定會員）\n需求：示範活動想參加\n希望日期：示範日期・2 位\nAI 已記錄需求，未承諾任何結果\n下一步：請在 LINE 官方帳號與顧客聯繫確認\n${link("查看門市提醒")}`)] : []),
    sample("supportFinal", "真人客服催辦", `⚠️ 真人客服仍未接手\n已等待超過 30 分鐘。\n這是最後一次即時提醒，後續會保留在今日待辦。\n${link("前往後台接手")}`),
    sample("payment", "待確認付款", course
      ? `課程方案待確認付款\n示範門市\n顧客：示範學員\n方案：示範課程方案\n應付金額：NT$2400\n請至後台核對入帳後再確認發卡。\n${link("查看待核帳訂單")}`
      : `💰 等待確認入帳\n姓名：示範顧客\n方案：示範方案\n金額：NT$2,400\n後四碼：1234\n${link("前往後台確認")}`),
    sample("incomplete", course ? "出席待處理" : "服務未完成", `${course ? "🔔 課程出席尚未處理" : "🔔 服務尚未完成"}\n顧客：示範顧客\n預約日期：示範日期\n預約時間：14:00\n狀態：${course ? "課程結束一小時後仍待處理出席，包含已報到者" : "服務時段結束後仍未完成"}\n${link("前往後台處理")}`),
    ...(!course && !beauty ? [sample("managerReport", "AI 數位店長日報", `📊 AI 數位店長日報｜示範日期\n■ 今日營運（截至 22:00）\n營收 NT$12,300｜服務 15 人次\n■ AI 今日工作成果\n完整回覆 12 輪｜轉達顧客需求 2 筆\n■ 今日顧客關懷成果\nAI 關懷｜今日AI自主關懷：送出 3 位（AI 撰寫 3）\nAI 關懷｜近 14 天關懷成果：已關懷 11 位・回覆 2・預約 1・回店 1・續購 0・停收 0（關懷後的行為，不代表關懷造成）\n■ 尚未完成・需店長處理\n顧客需求：待處理 2｜近 24 小時新增 1\n・示範顧客｜希望參加示範活動，2 位\n→ 確認活動名額及報名方式，並回覆顧客\n■ 明日營運及預約\n預約 8 筆（11 人）\n可預約 4 個時段・剩 9 位：10:00、11:00、14:00、16:00\n（AI 數位管家每晚自動發送；內容依通知人員連結的後台帳號權限顯示，沒有資料的區塊不出現）\n${link("查看待辦")}`)] : []),
    sample("digest", "每日待辦摘要", `☀️ 今日待辦\n💰 待確認付款：2 筆\n🔔 ${course ? "昨日待處理出席：3 人次" : "昨日未完成服務：3 筆"}\n🙋 尚未接手客服：1 位\n共 6 件待處理\n${link("前往接手客服")}`),
  ].filter(item => !beauty || managerNotificationOptions(false,true).some(option=>option.key===item.key)).map(item=>{
    if(!beauty)return item;
    if(item.key==="sameDay"||item.key==="trial")return sample(item.key,item.key==="trial"?"新體驗預約":"當日新預約",`${item.key==="trial"?"新體驗預約":"今日新增預約"}\n示範門市\n預約人：示範顧客\n人數：2 位\n本人｜示範按摩｜示範日期 14:00–15:30\n同行者｜示範做臉｜示範日期 14:00–15:00\n${link("查看預約")}`);
    if(item.key==="payment")return sample("payment","待確認付款",`美業方案待確認付款\n示範門市\n顧客：示範顧客\n方案：示範次數方案\n應付金額：NT$2400\n後四碼：1234\n${link("查看待核帳訂單")}`);
    if(item.key==="incomplete")return sample("incomplete","服務未完成",`服務尚未完成\n示範門市\n示範顧客｜示範按摩\n示範日期 14:00–15:30\n服務結束一小時後仍未完成，請核對。\n${link("前往後台處理")}`);
    if(item.key==="digest")return sample("digest","每日待辦摘要",`今日待辦\n示範門市\n待確認付款：2 筆\n昨日未完成服務：3 筆\n${link("前往後台")}`);
    return item;
  });
}
