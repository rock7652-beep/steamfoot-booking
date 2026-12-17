/**
 * First steamfoot trial: questions customers ask before booking. One source for the public trial page
 * and the store AI, so the store never maintains the same answers twice (duration, group size,
 * membership, payment, confirmation).
 */
export function steamfootTrialFaq(input: { storeLabel?: string; where?: string; omitHealth?: boolean } = {}) {
  const store = input.storeLabel ?? "門市";
  const where = input.where ?? "這一頁";
  return [
    { question: "第一次來，需要先加入會員嗎？", answer: `不需要。直接在${where}選日期、時段、人數，留下姓名與手機即可完成預約。` },
    { question: "一次可以預約幾個人？", answer: "一次可預約 1–2 人；系統會依照該時段剩餘名額提供可選人數。" },
    { question: "體驗大約需要多久？", answer: "首次蒸足體驗約 45 分鐘，建議另外保留抵達、說明與付款的時間。" },
    { question: "預約後需要先付款嗎？", answer: `不用。預約成功後，依約到${store}完成體驗，再由門市店長協助付款。` },
    { question: "送出後，怎麼知道有沒有預約成功？", answer: `頁面會顯示預約成功資訊，同時系統會直接在${store}後台建立首次體驗預約。` },
    ...(input.omitHealth ? [] : [{ question: "有特殊健康狀況，也可以預約嗎？", answer: "如有懷孕、慢性病、近期手術或其他需要留意的狀況，建議預約前先透過官方 LINE 詢問，必要時先諮詢專業醫療人員。" }]),
  ];
}
