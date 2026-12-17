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
