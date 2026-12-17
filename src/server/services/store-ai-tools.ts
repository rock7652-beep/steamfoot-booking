import "server-only";
import { addTaiwanDuration, isAnalysisDate, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import type { AiButlerSettings } from "@/lib/ai-butler-settings";
import type { AiDialogueTool } from "./brand-ai-provider";
import { computeDaySlots } from "./day-slot-availability";

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
export const STORE_AI_AVAILABILITY_DAYS = 62;

/**
 * Tools offered to the store's AI, filtered by the store's work permissions.
 * Every tool is bound to the server-resolved storeId; model arguments never
 * choose the tenant. These are read-only and return no personal data.
 */
export function storeAiTools(storeId: string, settings: Pick<AiButlerSettings, "capabilities">, onSlots?: (times: string[]) => void): AiDialogueTool[] {
  const tools: AiDialogueTool[] = [];
  if (settings.capabilities.availability) {
    tools.push({
      name: "get_available_slots",
      description: "查詢某一天（台灣日期）顧客可預約的時段與剩餘名額（已含單日加開、公休、名額與截止；勿用每週營業時間推測）。",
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
        onSlots?.(open.map(slot => slot.time));
        return { text: JSON.stringify({
          date, weekday: `週${WEEKDAYS[parseTaiwanDateToDbDate(date).getUTCDay()]}`, availableSlots: open,
          ...(open.length ? {} : { note: "當日沒有可預約時段（可能公休、額滿、已過截止時間或超出可預約範圍）" }),
        }) };
      },
    });
  }
  return tools;
}
