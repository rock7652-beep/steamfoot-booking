import { describe, expect, it, vi } from "vitest";
import { guardStoreAiCourseRelay } from "@/server/services/store-ai-course-relay";
import type { StoreAiSession } from "@/server/services/store-ai-operation";

const tool = (name: string, reply: object = {}) => ({
  name, description: "", parameters: {}, sourceId: name, run: vi.fn(async () => ({ text: JSON.stringify(reply) })),
});
const catalog = { classes: [{ name: "肌力循環", selfBookableNext: [{ date: "2027-01-04", time: "17:00", seatsLeft: 4 }] }, { name: "私人課", selfBookableNext: [] }] };
const op = (fields: object) => ({ operations: [{ intent: "BOOK", date: null, time: null, item: null, ...fields }] });
function setup(lookup: object = catalog, canBook = true, session: StoreAiSession = { turn: 1 }, booked: object = {}) {
  const relay = tool("relay_customer_request", { requestRecorded: true });
  const tools = guardStoreAiCourseRelay([tool("get_course_catalog", lookup), relay, ...(canBook ? [tool("book_appointment", booked)] : [])], session);
  const run = async (name: string, args: object = {}) => JSON.parse((await tools.find((t) => t.name === name)!.run(args)).text);
  return { relay, run };
}

describe("a question about other classes is answered, not handed to the store", () => {
  it("does not relay booking a class the member can book, whatever date is stated", async () => {
    for (const fields of [{}, { intent: "RESCHEDULE" }, { item: "肌力循環" }, { date: "2027-01-03", time: "19:00" },
      { intent: "RESCHEDULE", fromDate: "2020-01-01", date: "2027-01-05", item: "肌力循環" }]) {
      const { relay, run } = setup();
      await run("get_course_catalog");
      expect(await run("relay_customer_request", op(fields))).toMatchObject({ requestRecorded: false, error: "RELAY_NOT_AUTHORIZED" });
      expect(relay.run).not.toHaveBeenCalled();
    }
  });

  it("still relays a change to an upcoming booking, another class and every other need", async () => {
    for (const fields of [{ intent: "RESCHEDULE", fromDate: "2999-01-01" }, { item: "私人課" }, { intent: "REFUND" }, { intent: "OTHER" }]) {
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

  it("relays what the booking tool left to the store, and a need the member repeats after being asked to choose", async () => {
    for (const booked of [{ executed: false, relayNeeded: true }, { executed: false, error: "BOOKING_REFUSED" }]) {
      const { relay, run } = setup(catalog, true, { turn: 1 }, booked);
      await run("get_course_catalog");
      await run("book_appointment");
      await run("relay_customer_request", op({ item: "肌力循環" }));
      expect(relay.run).toHaveBeenCalledOnce();
    }
    const session: StoreAiSession = { turn: 1 };
    const first = setup(catalog, true, session);
    await first.run("get_course_catalog");
    for (let i = 0; i < 2; i++) await first.run("relay_customer_request", op({}));
    expect(first.relay.run).not.toHaveBeenCalled();
    session.turn = 2;
    const later = setup(catalog, true, session);
    await later.run("get_course_catalog");
    await later.run("relay_customer_request", op({}));
    expect(later.relay.run).toHaveBeenCalledOnce();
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
