import { describe, expect, it, vi } from "vitest";
import { guardStoreAiCourseRelay } from "@/server/services/store-ai-course-relay";

const tool = (name: string, reply: object = {}) => ({
  name, description: "", parameters: {}, sourceId: name, run: vi.fn(async () => ({ text: JSON.stringify(reply) })),
});
const catalog = { classes: [{ name: "肌力循環", selfBookableNext: [{ date: "2027-01-04", time: "17:00", seatsLeft: 4 }] }, { name: "私人課", selfBookableNext: [] }] };
const op = (fields: object) => ({ operations: [{ intent: "BOOK", date: null, time: null, item: null, ...fields }] });
function setup(lookup: object = catalog, canBook = true) {
  const relay = tool("relay_customer_request", { requestRecorded: true });
  const tools = guardStoreAiCourseRelay([tool("get_course_catalog", lookup), relay, ...(canBook ? [tool("book_appointment")] : [])]);
  const run = async (name: string, args: object = {}) => JSON.parse((await tools.find((t) => t.name === name)!.run(args)).text);
  return { relay, run };
}

describe("a question about other classes is answered, not handed to the store", () => {
  it("does not relay a booking without a chosen date once a bookable class was found", async () => {
    for (const fields of [{}, { intent: "RESCHEDULE" }, { item: "肌力循環" }]) {
      const { relay, run } = setup();
      await run("get_course_catalog");
      expect(await run("relay_customer_request", op(fields))).toMatchObject({ requestRecorded: false, error: "RELAY_NOT_AUTHORIZED" });
      expect(relay.run).not.toHaveBeenCalled();
    }
  });

  it("still relays a chosen date, another class and every other need", async () => {
    for (const fields of [{ date: "2027-01-02", time: "19:00" }, { item: "私人課" }, { intent: "REFUND" }, { intent: "OTHER" }]) {
      const { relay, run } = setup();
      await run("get_course_catalog");
      expect(await run("relay_customer_request", op(fields))).toEqual({ requestRecorded: true });
      expect(relay.run).toHaveBeenCalledOnce();
    }
    const { relay, run } = setup();
    await run("get_course_catalog");
    await run("relay_customer_request", { operations: [] });
    expect(relay.run).toHaveBeenCalledOnce();
  });

  it("relays when nothing bookable was found, no lookup ran, or the member cannot book here", async () => {
    for (const [lookup, canBook, look] of [[{ classes: [] }, true, true], [catalog, true, false], [catalog, false, true]] as const) {
      const { relay, run } = setup(lookup, canBook);
      if (look) await run("get_course_catalog");
      await run("relay_customer_request", op({}));
      expect(relay.run).toHaveBeenCalledOnce();
    }
  });
});
