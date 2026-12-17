// Keep customer disclosures available for follow-ups. An assistant's example is never a disclosure.
export function customerEnquiry(recent: readonly { speaker: "user" | "assistant"; text: string }[], message: string) {
  return [...recent.filter(turn => turn.speaker === "user").map(turn => turn.text), message].join("\n");
}

export const nextStep = {
  create: "要幫您安排下一次預約嗎？",
  choose: "您想預約哪個時段呢？",
  adjust: "需要幫您調整時間嗎？",
};

export function bookingGuidance(create: boolean, move: boolean) {
  const actions = [create && "有餘堂邀約、有位問時段", move && "需改期問新時間"].filter(Boolean);
  return "餘額列效期，完整同單位才加總。" +
    (actions.length ? actions.join("、") + "，勿重問強推，邀約非確認。" : "");
}

type Plan = { plan: string; remaining: number; unit: string; available?: number; expiryDate?: string };
export function describePlans(plans: Plan[], limited: boolean) {
  const unit = plans[0]?.unit;
  const total = plans.reduce((sum, p) => sum + p.remaining, 0);
  const complete = !limited && !!unit && plans.every(p => p.unit === unit && p.remaining >= 0 && Number.isSafeInteger(p.remaining));
  const lines = plans.map(p => {
    const date = p.expiryDate;
    const expiry = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.replaceAll("-", "/") + " 到期" : date;
    return "・" + [p.plan, "剩餘 " + p.remaining + p.unit,
      p.available != null ? "可用 " + p.available + p.unit : "", expiry].filter(Boolean).join("，");
  });
  if (complete && Number.isSafeInteger(total)) lines.unshift(`您目前共剩 ${total}${unit}。`);
  return lines;
}

// Only decorate a validated reply. This never issues a booking or supplies a time.
export function completeTrialReply(text: string, message: string, recent: Parameters<typeof customerEnquiry>[0],
  slots: readonly string[], trial: boolean) {
  const history = customerEnquiry(recent, message);
  if (!text.trim() || text.length > 460 || /[?？]|請選|請回覆|告訴我|想預約|想哪天|要幫|是否要|幫您查空位|已預約|預約成功|無法|不適合|暫緩|先不要|不建議|就醫|醫師|已額滿|沒有空位|沒有可預約/u.test(text)
    || /孕|傷|醫|禁熱|受熱|麻木|不舒服|不適|發燒|流膿|沒感覺|感覺不到|感染|手術|禁忌|疾病|過敏|安全嗎/u.test(history)
    || /先看看|先不用|不用|不想|不要|只問|先問問|只想|純粹|謝謝|感謝|取消|改期|改時間|已經約|已約|轉人工|客訴/u.test(message)) return text;
  const prior = recent.filter(t => t.speaker === "assistant").map(t => t.text).join("\n");
  if (slots.length && /空位|時段|有位|名額|還能約|可以約/u.test(message)
    && slots.some(time => text.includes(time)) && !/哪.*時段|想約幾點|想預約哪/u.test(prior)) {
    return text + "\n\n" + nextStep.choose;
  }
  if (trial && !slots.length && /體驗|第一次|初次/u.test(message)
    && /多久|幾分鐘|多長|費用|價錢|多少錢|價格|流程|怎麼進行/u.test(message)
    && /分鐘|小時|元|NT\$|流程|抵達|報到/u.test(text)
    && !/今天|明天|後天|週|星期|禮拜|哪天|日期|[0-9]+[月日號點:/]|上午|下午|晚上/u.test(history)
    && !/哪天|哪一天|哪個時段|查空位|想預約|什麼時候/u.test(prior)) {
    return text + "\n\n想哪天來體驗呢？我可以幫您查空位。";
  }
  return text;
}
