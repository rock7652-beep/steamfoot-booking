import { describe, expect, it } from "vitest";
import { STORE_AI_CONFIRM_TTL_MS, storeAiConfirmation, type StoreAiSession } from "@/server/services/store-ai-operation";
import { STEAM_CUSTOMER_SELF_SERVICE_HOURS, steamCustomerSelfServiceOpen } from "@/lib/booking-constants";

const d = { bookingId: "b1", date: "2026-12-10", time: "10:00", people: 2 };

describe("shared AI store-operation confirmation (P2-1)", () => {
  it("runs only on a later message confirming the same details, within the TTL", () => {
    let t = 1_000;
    const session: StoreAiSession = { turn: 1 };
    const c = storeAiConfirmation(session, "pendingBooking", () => t);
    expect(c.confirmedEarlier("RESCHEDULE", d)).toBe(false);
    c.remember("RESCHEDULE", d);
    expect(c.confirmedEarlier("RESCHEDULE", d)).toBe(false); // same message
    session.turn = 2;
    expect(c.confirmedEarlier("RESCHEDULE", d)).toBe(true);
    expect(c.confirmedEarlier("RESCHEDULE", { ...d, people: 3 })).toBe(false);
    expect(c.confirmedEarlier("CREATE", d)).toBe(false);
    expect(c.confirmedEarlier("RESCHEDULE", { ...d, from: 2 })).toBe(false);
    t += STORE_AI_CONFIRM_TTL_MS + 1;
    expect(c.confirmedEarlier("RESCHEDULE", d)).toBe(false);
  });

  it("a re-preview of identical details keeps the earlier preview; different details replace it", () => {
    const session: StoreAiSession = { turn: 1 };
    const c = storeAiConfirmation(session, "pending", () => 5);
    const first = c.remember("CANCEL", d);
    session.turn = 2;
    expect(c.remember("CANCEL", d)).toBe(first);
    expect(c.confirmedEarlier("CANCEL", d)).toBe(true);
    c.remember("NO_SHOW", d);
    expect(c.confirmedEarlier("NO_SHOW", d)).toBe(false);
    c.clear();
    expect(session.pending).toBeUndefined();
  });

  it("keeps the two slots independent for compound requests", () => {
    const session: StoreAiSession = { turn: 1 };
    storeAiConfirmation(session, "pending", () => 1).remember("NO_SHOW_MAKEUP", d);
    storeAiConfirmation(session, "pendingBooking", () => 1).remember("CREATE", { date: "2026-12-11", time: "11:00", people: 1 });
    session.turn = 2;
    expect(storeAiConfirmation(session, "pending", () => 1).confirmedEarlier("NO_SHOW_MAKEUP", d)).toBe(true);
    expect(storeAiConfirmation(session, "pendingBooking", () => 1).confirmedEarlier("CREATE", { date: "2026-12-11", time: "11:00", people: 1 })).toBe(true);
  });

  it("a preview saved before the shared flow (field action) is still confirmable once", () => {
    const session = { turn: 2, pending: { bookingId: "b1", action: "CANCEL", date: d.date, time: d.time, people: 2, turn: 1, at: 1 } } as unknown as StoreAiSession;
    expect(storeAiConfirmation(session, "pending", () => 2).confirmedEarlier("CANCEL", d)).toBe(true);
  });
});

describe("the one steamfoot customer self-service rule", () => {
  const date = new Date("2026-12-10T00:00:00.000Z"); // DB date: Taiwan 2026-12-10
  const start = Date.parse("2026-12-10T10:00:00+08:00");
  it("is open at exactly 12 hours before the start and closed within it", () => {
    expect(STEAM_CUSTOMER_SELF_SERVICE_HOURS).toBe(12);
    expect(steamCustomerSelfServiceOpen(date, "10:00", start - 12 * 3_600_000)).toBe(true);
    expect(steamCustomerSelfServiceOpen(date, "10:00", start - 12 * 3_600_000 + 1)).toBe(false);
  });
});
