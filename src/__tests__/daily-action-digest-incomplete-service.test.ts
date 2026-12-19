import { beforeEach, describe, expect, it, vi } from "vitest";

const { bookingCount } = vi.hoisted(() => ({
  bookingCount: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    booking: { count: bookingCount },
  },
}));

import {
  countYesterdayIncompleteServices,
  incompleteBookingWhere,
  storeManagerReportEveningFrom,
  yesterdayBookingDateTaipei,
  yesterdayIncompleteBookingWhere,
} from "@/server/services/daily-action-digest";

describe("daily action digest yesterday incomplete services", () => {
  beforeEach(() => {
    bookingCount.mockReset();
  });

  it("uses the Asia/Taipei date boundary", () => {
    expect(yesterdayBookingDateTaipei(new Date("2026-07-30T15:59:59.999Z"))).toEqual(
      new Date("2026-07-29T00:00:00.000Z"),
    );
    expect(yesterdayBookingDateTaipei(new Date("2026-07-30T16:00:00.000Z"))).toEqual(
      new Date("2026-07-30T00:00:00.000Z"),
    );
  });

  it("queries the exact previous booking date instead of all older bookings", () => {
    const where = yesterdayIncompleteBookingWhere(
      "store-zhubei",
      new Date("2026-07-31T01:19:36.979Z"),
    );

    expect(where.bookingDate).toEqual(new Date("2026-07-30T00:00:00.000Z"));
    expect(where.bookingDate).not.toHaveProperty("lt");
  });

  it("excludes completed and cancelled bookings", () => {
    const where = yesterdayIncompleteBookingWhere(
      "store-zhubei",
      new Date("2026-07-31T01:19:36.979Z"),
    );

    expect(where.bookingStatus).toEqual({ in: ["PENDING", "CONFIRMED"] });
    expect(where.bookingStatus).not.toEqual(
      expect.objectContaining({ in: expect.arrayContaining(["COMPLETED"]) }),
    );
    expect(where.bookingStatus).not.toEqual(
      expect.objectContaining({ in: expect.arrayContaining(["CANCELLED"]) }),
    );
  });

  it("keeps genuinely incomplete pending and confirmed bookings eligible", async () => {
    bookingCount.mockResolvedValue(1);

    await expect(
      countYesterdayIncompleteServices(
        "store-zhubei",
        new Date("2026-07-31T01:19:36.979Z"),
      ),
    ).resolves.toBe(1);
    expect(bookingCount).toHaveBeenCalledWith({
      where: expect.objectContaining({
        bookingStatus: { in: ["PENDING", "CONFIRMED"] },
      }),
    });
  });

  it("keeps the query strictly scoped to the requested store", async () => {
    bookingCount.mockResolvedValue(0);

    await countYesterdayIncompleteServices(
      "store-zhubei",
      new Date("2026-07-31T01:19:36.979Z"),
    );

    expect(bookingCount).toHaveBeenCalledWith({
      where: expect.objectContaining({
        storeId: "store-zhubei",
        bookingDate: new Date("2026-07-30T00:00:00.000Z"),
      }),
    });
  });

  it("at 22:00 Taipei counts today's bookings that have started, not tomorrow's", () => {
    const at22 = new Date("2026-07-30T14:00:00.000Z"); // 台北 7/30 22:00
    expect(incompleteBookingWhere("s", at22, "today")).toEqual({ storeId: "s", bookingDate: new Date("2026-07-30T00:00:00.000Z"),
      bookingStatus: { in: ["PENDING", "CONFIRMED"] }, slotTime: { lt: "22:00" } });
    // Just after midnight Taipei the day has turned.
    expect(incompleteBookingWhere("s", new Date("2026-07-30T16:00:00.000Z"), "today").bookingDate)
      .toEqual(new Date("2026-07-31T00:00:00.000Z"));
    expect(incompleteBookingWhere("s", at22)).toEqual(yesterdayIncompleteBookingWhere("s", at22));
  });

  it("the evening report window starts at 21:00 Taipei of the reported day", () => {
    expect(storeManagerReportEveningFrom("2026-07-30")).toEqual(new Date("2026-07-30T13:00:00.000Z"));
  });
});
