import { toLocalDateStr } from "@/lib/date-utils";
import type { AiDialogueTool } from "./brand-ai-provider";
import { STORE_AI_CONFIRM_TTL_MS, type StoreAiSession } from "./store-ai-operation";

const LOOKUPS = new Set(["get_course_schedule", "get_course_catalog"]);
const BOOKING_TOOLS = new Set(["book_appointment", "reschedule_booking", "report_cannot_attend"]);
const STORE_ERRORS = new Set(["BOOKING_REFUSED", "INSUFFICIENT_ENTITLEMENT"]);
type Row = { name?: unknown; selfBookable?: unknown; selfBookableNext?: unknown };
type Operation = { intent?: unknown; item?: unknown; fromDate?: unknown };

/** Names of the classes a lookup showed the member can book themselves. */
function bookableNames(text: string): string[] {
  try {
    const { classes, alternatives } = JSON.parse(text) as { classes?: Row[]; alternatives?: Row[] };
    return [...(classes ?? []), ...(alternatives ?? [])]
      .filter((row) => row.selfBookable === true || (Array.isArray(row.selfBookableNext) && row.selfBookableNext.length > 0))
      .map((row) => String(row.name));
  } catch {
    return [];
  }
}

/** The booking tool itself found that only the store can finish this. */
function needsStore(text: string): boolean {
  try {
    const result = JSON.parse(text) as { relayNeeded?: unknown; error?: unknown };
    return result.relayNeeded === true || STORE_ERRORS.has(String(result.error));
  } catch {
    return false;
  }
}

/**
 * A member asking whether another class is possible gets the bookable classes, not a store task. Judged from records
 * only: this turn's lookup found a class they can book themselves, and the relay states only booking such a class
 * (also when the date it states is the full or missed one). The store still hears of a change to an upcoming booking,
 * what the booking tool could not do, another class, a refund, a complaint or any other need, and of this same need
 * when the member, asked to choose, still wants the store in a later message.
 */
export function guardStoreAiCourseRelay(tools: AiDialogueTool[], session: StoreAiSession): AiDialogueTool[] {
  if (!tools.some((tool) => tool.name === "book_appointment")) return tools;
  const bookable = new Set<string>();
  let storeOnly = false;
  return tools.map((tool) => {
    if (LOOKUPS.has(tool.name) || BOOKING_TOOLS.has(tool.name)) return { ...tool, run: async (args) => {
      const result = await tool.run(args);
      if (LOOKUPS.has(tool.name)) for (const name of bookableNames(result.text)) bookable.add(name);
      else if (needsStore(result.text)) storeOnly = true;
      return result;
    } };
    if (tool.name !== "relay_customer_request") return tool;
    return { ...tool, run: async (args) => {
      const operations = (args as { operations?: unknown } | null)?.operations;
      const today = toLocalDateStr();
      const selfService = Array.isArray(operations) && operations.length > 0 && operations.every((op: Operation | null) =>
        (op?.intent === "BOOK" || (op?.intent === "RESCHEDULE" && !(typeof op.fromDate === "string" && op.fromDate >= today)))
          && (!op.item || bookable.has(String(op.item))));
      const asked = session.classChoice;
      const alreadyAsked = !!asked && asked.turn < session.turn && Date.now() - asked.at <= STORE_AI_CONFIRM_TTL_MS;
      if (!bookable.size || !selfService || storeOnly || alreadyAsked) return tool.run(args);
      session.classChoice = { turn: session.turn, at: Date.now() };
      return { text: JSON.stringify({ requestRecorded: false, error: "RELAY_NOT_AUTHORIZED",
        note: "有可自行預約的場次，未通知門市；請提供查到的場次讓顧客選擇。" }) };
    } };
  });
}
