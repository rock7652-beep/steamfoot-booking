import "server-only";
import { addTaiwanDuration, isAnalysisDate, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import type { AiButlerSettings } from "@/lib/ai-butler-settings";
import type { AiDialogueTool } from "./brand-ai-provider";
import { storeAiClockTimes } from "./store-ai-customer-habits";
import { computeDaySlots } from "./day-slot-availability";

// A model-supplied date alone is not a reason to read capacity. Only the
// current customer turn (including unanswered fragments) supplies the scope.
const slotTerms = ["時段", "名額", "空位", "空檔", "有位", "有空"];
function hasAvailabilityScope(turn: string) {
  const text = turn.normalize("NFKC");
  return [...slotTerms, "幾點", "何時", "哪天", "什麼時候", "預約", "訂位", "改期", "加人"]
    .some(unit => text.includes(unit)) || storeAiClockTimes(text).size > 0 ||
    text.split("\n").some(part => {
      const day = part.trim();
      return isAnalysisDate(day) || ["今天", "今日", "明天", "明日", "後天", "早上", "上午", "下午", "晚上"].includes(day);
    });
}

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
export const STORE_AI_AVAILABILITY_DAYS = 62;

/**
 * Tools offered to the store's AI, filtered by the store's work permissions.
 * Every tool is bound to the server-resolved storeId; model arguments never
 * choose the tenant. These are read-only and return no personal data.
 */
export function storeAiTools(storeId: string, settings: Pick<AiButlerSettings, "capabilities">, customerTurn?: string, previousQuestion = ""): AiDialogueTool[] {
  const tools: AiDialogueTool[] = [];
  if (settings.capabilities.availability) {
    tools.push({
      name: "get_available_slots",
      // A follow-up about capacity needs a fresh read, not the previous reply's snapshot.
      firstRead: !!customerTurn && slotTerms.some(term => customerTurn.includes(term)) &&
        storeAiClockTimes(previousQuestion).size > 0 &&
        Array.from(previousQuestion).some((_, i) => isAnalysisDate(previousQuestion.slice(i, i + 10))),
      disabled: customerTurn !== undefined && !hasAvailabilityScope(customerTurn),
      description: "查詢某天（台灣日期）可預約時段，已計入加開、公休與截止，勿從每週營業時間推測。seatsLeft 是扣除所有既有預約（含顧客自己的預約）後還能再加的位數，原時段加人只比較新增人數。",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: { date: { type: "string", description: "台灣日期 YYYY-MM-DD" } },
        required: ["date"],
      },
      sourceId: "tool-availability",
      kind: "query",
      run: async (args) => {
        const date = (args as { date?: unknown })?.date;
        const today = toLocalDateStr();
        if (typeof date !== "string" || !isAnalysisDate(date) || date < today || date > addTaiwanDuration(today, STORE_AI_AVAILABILITY_DAYS, "DAY"))
          return { text: JSON.stringify({ error: "DATE_OUT_OF_RANGE", allowed: `${today} 起 ${STORE_AI_AVAILABILITY_DAYS} 天內` }) };
        const { slots } = await computeDaySlots(storeId, date, { customer: true, allowPast: false });
        const open = slots.filter((slot) => slot.available > 0).map((slot) => ({ time: slot.startTime, seatsLeft: slot.available }));
        return { text: JSON.stringify({
          date, weekday: `週${WEEKDAYS[parseTaiwanDateToDbDate(date).getUTCDay()]}`, availableSlots: open,
          ...(open.length ? {} : { note: "當日沒有可預約時段（可能公休、額滿、已過截止時間或超出可預約範圍）" }),
        }) };
      },
    });
  }
  return tools;
}
