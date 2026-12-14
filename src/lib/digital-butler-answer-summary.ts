const ANSWER_LABELS: Record<string, string> = {
  name: "姓名",
  service: "服務項目",
  "service-item": "服務項目",
  "service-type": "服務項目",
  "contact-time": "方便聯絡時間",
};

function answerLabel(key: string): string {
  return ANSWER_LABELS[key] ?? key;
}

function answerText(value: unknown): string | null {
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const option = value as Record<string, unknown>;
  if (typeof option.label === "string" && option.label.trim()) {
    return option.label.trim();
  }
  if (typeof option.value === "string" || typeof option.value === "number") {
    return String(option.value);
  }
  return null;
}

export const STEAMFOOT_CARE_HANDOFF_REASON = "STEAMFOOT_POST_VISIT_CARE";
export const STEAMFOOT_CARE_HANDOFF_SUMMARY = "體驗後關懷，顧客已同意由店長一對一回覆";

export function isSteamfootCareHandoff(value: unknown): boolean {
  return Boolean(value && typeof value === "object" && !Array.isArray(value)
    && (value as Record<string, unknown>).handoffReason === STEAMFOOT_CARE_HANDOFF_REASON);
}

export function digitalButlerAnswerSummary(
  value: unknown,
  options: { isHumanSupportHandoff?: boolean } = {},
): string {
  if (options.isHumanSupportHandoff) {
    return isSteamfootCareHandoff(value) ? STEAMFOOT_CARE_HANDOFF_SUMMARY : "顧客希望轉接真人客服";
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) return "—";

  const answers = value as Record<string, unknown>;

  const entries = Object.entries(answers)
    .flatMap(([key, item]) => {
      const text = answerText(item);
      return text ? [`${answerLabel(key)}：${text}`] : [];
    })
    .slice(0, 4);

  return entries.length ? entries.join(" · ") : "—";
}
