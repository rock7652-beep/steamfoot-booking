import type { AiDialogueTool } from "./brand-ai-provider";

const LOOKUPS = new Set(["get_course_schedule", "get_course_catalog"]);
type Row = { name?: unknown; selfBookable?: unknown; selfBookableNext?: unknown };
type Operation = { intent?: unknown; date?: unknown; item?: unknown };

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

/**
 * A member asking whether another class is possible gets the bookable classes, not a store task. Judged from records
 * only: this turn's lookup found a class they can book themselves, and the relay states a booking without a chosen
 * date. A chosen date, another class, a refund, a complaint or any other need still reaches the store.
 */
export function guardStoreAiCourseRelay(tools: AiDialogueTool[]): AiDialogueTool[] {
  if (!tools.some((tool) => tool.name === "book_appointment")) return tools;
  const bookable = new Set<string>();
  return tools.map((tool) => {
    if (LOOKUPS.has(tool.name)) return { ...tool, run: async (args) => {
      const result = await tool.run(args);
      for (const name of bookableNames(result.text)) bookable.add(name);
      return result;
    } };
    if (tool.name !== "relay_customer_request") return tool;
    return { ...tool, run: async (args) => {
      const operations = (args as { operations?: unknown } | null)?.operations;
      const unchosen = Array.isArray(operations) && operations.length > 0 && operations.every((op: Operation | null) =>
        (op?.intent === "BOOK" || op?.intent === "RESCHEDULE") && !op.date && (!op.item || bookable.has(String(op.item))));
      if (bookable.size && unchosen) return { text: JSON.stringify({ requestRecorded: false, error: "RELAY_NOT_AUTHORIZED",
        note: "顧客還沒選定場次，且有可自行預約的場次，未通知門市；請提供查到的場次讓顧客選擇。" }) };
      return tool.run(args);
    } };
  });
}
