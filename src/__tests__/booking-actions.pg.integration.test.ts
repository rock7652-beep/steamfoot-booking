import { setPgRequestStore } from "@/__tests__/helpers/pg-request-context";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma, PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { resolveBookingIntegrationTestDatabaseUrl } from "@/__tests__/helpers/booking-integration-test-db";
import { buildBookingCreatePayloadHash } from "@/server/services/booking-submission-payload";

const boundary = vi.hoisted(() => ({
  requireSession: vi.fn(),
  requireWritablePermission: vi.fn(),
  checkMonthlyBookingLimitOrThrow: vi.fn(),
  revalidateBookings: vi.fn(),
  createBookingCreatedEvent: vi.fn(),
  createBookingCompletedEvent: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ auth: async () => ({ user: await boundary.requireSession() }) }));
vi.mock("@/lib/session", () => ({ requireSession: boundary.requireSession }));
vi.mock("@/lib/permissions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/permissions")>()),
  requireWritablePermission: boundary.requireWritablePermission,
}));
vi.mock("@/lib/usage-gate", () => ({
  checkMonthlyBookingLimitOrThrow: boundary.checkMonthlyBookingLimitOrThrow,
}));
vi.mock("@/lib/revalidation", () => ({ revalidateBookings: boundary.revalidateBookings }));
vi.mock("@/server/services/referral-events", () => ({
  createBookingCreatedEvent: boundary.createBookingCreatedEvent,
  createBookingCompletedEvent: boundary.createBookingCompletedEvent,
}));
vi.mock("@/server/services/session-balance-notifications", () => ({
  enqueueSessionBalanceNotifications: vi.fn(async () => []),
  dispatchSessionBalanceNotifications: vi.fn(async () => undefined),
}));

const testDatabaseUrl = resolveBookingIntegrationTestDatabaseUrl(process.env);
const describeWithPostgres = testDatabaseUrl ? describe : describe.skip;

type BookingActions = typeof import("@/server/actions/booking");

describeWithPostgres("booking production actions — real schema PostgreSQL", () => {
  const prisma = testDatabaseUrl ? new PrismaClient({ datasourceUrl: testDatabaseUrl }) : null;
  const db = () => {
    if (!prisma) throw new Error("Booking integration test database is not configured");
    return prisma;
  };
  let actions: Pick<BookingActions, "createBooking" | "updateBooking" | "markCompleted">;
  const stores = new Set<string>();

  const date = "2099-01-05";
  const dateObj = new Date(`${date}T00:00:00Z`);
  const expiryDate = new Date("2099-12-31T00:00:00Z");

  function uniquePrefix(label: string): string {
    return `bi_${label}_${randomUUID().replaceAll("-", "")}`;
  }

  function admin(storeId: string) {
    setPgRequestStore(storeId);
    const user = {
      id: `admin_${storeId}`,
      role: "ADMIN",
      storeId,
      storeSlug: null,
      staffId: null,
      customerId: null,
      email: null,
    };
    boundary.requireSession.mockResolvedValue(user);
    boundary.requireWritablePermission.mockResolvedValue(user);
  }

  async function createStore(label: string, capacity = 1) {
    const prefix = uniquePrefix(label);
    const storeId = `${prefix}_store`;
    stores.add(storeId);
    await db().store.create({
      data: { id: storeId, name: label, slug: `${prefix}_slug`, plan: "ALLIANCE" },
    });
    await db().shopConfig.create({
      data: { storeId, shopName: label, bookableUntilDate: expiryDate },
    });
    await db().businessHours.create({
      data: {
        storeId,
        dayOfWeek: dateObj.getUTCDay(),
        isOpen: true,
        openTime: "08:00",
        closeTime: "13:00",
        slotInterval: 60,
        defaultCapacity: capacity,
      },
    });
    const plan = await db().servicePlan.create({
      data: {
        id: `${prefix}_plan`,
        storeId,
        name: `${label} plan`,
        category: "PACKAGE",
        price: 1000,
        sessionCount: 10,
        validityDays: 36500,
      },
    });
    await db().user.create({ data: { id: `admin_${storeId}`, name: "Integration admin", role: "ADMIN" } });
    admin(storeId);
    return { prefix, storeId, planId: plan.id };
  }

  async function createCustomerWallet(
    base: Awaited<ReturnType<typeof createStore>>,
    label: string,
    options: { remaining?: number; ledger?: number } = {},
  ) {
    const remaining = options.remaining ?? 1;
    const ledger = options.ledger ?? remaining;
    const customer = await db().customer.create({
      data: {
        id: `${base.prefix}_${label}_customer`,
        storeId: base.storeId,
        name: label,
        phone: `${base.prefix}_${label}_phone`,
      },
    });
    const wallet = await db().customerPlanWallet.create({
      data: {
        id: `${base.prefix}_${label}_wallet`,
        customerId: customer.id,
        storeId: base.storeId,
        planId: base.planId,
        purchasedPrice: 1000,
        totalSessions: Math.max(remaining, ledger),
        remainingSessions: remaining,
        startDate: new Date("2098-01-01T00:00:00Z"),
        expiryDate,
      },
    });
    if (ledger > 0) {
      await db().walletSession.createMany({
        data: Array.from({ length: ledger }, (_, index) => ({
          id: `${base.prefix}_${label}_session_${index + 1}`,
          walletId: wallet.id,
          sessionNo: index + 1,
          status: "AVAILABLE" as const,
        })),
      });
    }
    return { customer, wallet };
  }

  function createInput(
    base: Awaited<ReturnType<typeof createStore>>,
    holder: Awaited<ReturnType<typeof createCustomerWallet>>,
    slotTime: string,
    people = 1,
    isMakeup = false,
  ) {
    return {
      customerId: holder.customer.id,
      bookingDate: date,
      slotTime,
      bookingType: "PACKAGE_SESSION" as const,
      servicePlanId: base.planId,
      customerPlanWalletId: holder.wallet.id,
      people,
      isMakeup,
      skipDutyCheck: true,
    };
  }

  async function startTogether<T, U>(left: () => Promise<T>, right: () => Promise<U>) {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const leftRun = (async () => { await gate; return left(); })();
    const rightRun = (async () => { await gate; return right(); })();
    release();
    return Promise.all([leftRun, rightRun] as const);
  }

  async function cleanupTrackedStores() {
    const storeIds = [...stores];
    if (storeIds.length === 0) return;

    const [bookings, customers, wallets, credits] = await Promise.all([
      db().booking.findMany({ where: { storeId: { in: storeIds } }, select: { id: true } }),
      db().customer.findMany({ where: { storeId: { in: storeIds } }, select: { id: true } }),
      db().customerPlanWallet.findMany({ where: { storeId: { in: storeIds } }, select: { id: true } }),
      db().makeupCredit.findMany({ where: { storeId: { in: storeIds } }, select: { id: true } }),
    ]);
    const bookingIds = bookings.map(({ id }) => id);
    const customerIds = customers.map(({ id }) => id);
    const walletIds = wallets.map(({ id }) => id);
    const creditIds = credits.map(({ id }) => id);

    await db().$transaction(async (tx) => {
      await tx.bookingSubmission.deleteMany({ where: { storeId: { in: storeIds } } });
      await tx.bookingMakeupCredit.deleteMany({ where: { storeId: { in: storeIds } } });
      await tx.messageLog.deleteMany({ where: { storeId: { in: storeIds } } });
      await tx.referralEvent.deleteMany({ where: { storeId: { in: storeIds } } });
      await tx.reminder.deleteMany({ where: { bookingId: { in: bookingIds } } });
      await tx.transactionAuditLog.deleteMany({ where: { storeId: { in: storeIds } } });
      await tx.transaction.deleteMany({ where: { storeId: { in: storeIds } } });
      await tx.walletSession.deleteMany({ where: { walletId: { in: walletIds } } });
      await tx.booking.updateMany({
        where: { id: { in: bookingIds } },
        data: { makeupCreditId: null },
      });
      await tx.makeupCredit.deleteMany({ where: { id: { in: creditIds } } });
      await tx.booking.deleteMany({ where: { id: { in: bookingIds } } });
      await tx.customerPlanWallet.deleteMany({ where: { id: { in: walletIds } } });
      await tx.servicePlan.deleteMany({ where: { storeId: { in: storeIds } } });
      await tx.slotOverride.deleteMany({ where: { storeId: { in: storeIds } } });
      await tx.specialBusinessDay.deleteMany({ where: { storeId: { in: storeIds } } });
      await tx.businessHours.deleteMany({ where: { storeId: { in: storeIds } } });
      await tx.shopConfig.deleteMany({ where: { storeId: { in: storeIds } } });
      await tx.staff.deleteMany({ where: { storeId: { in: storeIds } } });
      await tx.pointRecord.deleteMany({ where: { customerId: { in: customerIds } } });
      await tx.customer.deleteMany({ where: { id: { in: customerIds } } });
      await tx.auditLog.deleteMany({ where: { storeId: { in: storeIds } } });
      await tx.user.deleteMany({ where: { id: { in: storeIds.map(id => `admin_${id}`) } } });
      await tx.store.deleteMany({ where: { id: { in: storeIds } } });
    });

    const residualCounts = await Promise.all([
      db().bookingSubmission.count({ where: { storeId: { in: storeIds } } }),
      db().booking.count({ where: { id: { in: bookingIds } } }),
      db().customer.count({ where: { id: { in: customerIds } } }),
      db().store.count({ where: { id: { in: storeIds } } }),
      db().walletSession.count({ where: { walletId: { in: walletIds } } }),
      db().makeupCredit.count({ where: { id: { in: creditIds } } }),
      db().bookingMakeupCredit.count({ where: { storeId: { in: storeIds } } }),
    ]);
    expect(residualCounts).toEqual([0, 0, 0, 0, 0, 0, 0]);
    stores.clear();
  }

  beforeAll(async () => {
    vi.doMock("@/lib/db", () => ({ prisma: db() }));
    actions = await import("@/server/actions/booking");
  });

  beforeEach(() => {
    vi.clearAllMocks();
    boundary.checkMonthlyBookingLimitOrThrow.mockResolvedValue(undefined);
    boundary.createBookingCreatedEvent.mockResolvedValue(undefined);
    boundary.createBookingCompletedEvent.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await cleanupTrackedStores();
  });

  afterAll(async () => {
    await db().$disconnect();
  });

  it("A: serializes two production creates competing for the last seat", async () => {
    const base = await createStore("create-create");
    const a = await createCustomerWallet(base, "a");
    const b = await createCustomerWallet(base, "b");

    const results = await startTogether(
      () => actions.createBooking(createInput(base, a, "10:00")),
      () => actions.createBooking(createInput(base, b, "10:00")),
    );

    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(results.filter((result) => !result.success)).toHaveLength(1);
    const bookings = await db().booking.findMany({ where: { storeId: base.storeId } });
    expect(bookings).toHaveLength(1);
    expect(bookings.reduce((sum, booking) => sum + booking.people, 0)).toBe(1);
    const sessions = await db().walletSession.findMany({
      where: { wallet: { storeId: base.storeId } },
      orderBy: { id: "asc" },
    });
    expect(sessions.filter((session) => session.status === "RESERVED")).toHaveLength(1);
    expect(sessions.find((session) => session.status === "RESERVED")?.bookingId).toBe(bookings[0]?.id);
    expect(sessions.filter((session) => session.status === "AVAILABLE")).toHaveLength(1);
  });

  it("B: serializes production create against production reschedule", async () => {
    const base = await createStore("create-move");
    const a = await createCustomerWallet(base, "a");
    const b = await createCustomerWallet(base, "b");
    const source = await actions.createBooking(createInput(base, a, "09:00"));
    expect(source.success).toBe(true);
    if (!source.success) return;

    const results = await startTogether(
      () => actions.createBooking(createInput(base, b, "10:00")),
      () => actions.updateBooking(source.data.bookingId, { bookingDate: date, slotTime: "10:00" }),
    );
    expect(results.filter((result) => result.success)).toHaveLength(1);
    const target = await db().booking.findMany({
      where: { storeId: base.storeId, bookingDate: dateObj, slotTime: "10:00", bookingStatus: { in: ["PENDING", "CONFIRMED"] } },
    });
    expect(target.reduce((sum, booking) => sum + booking.people, 0)).toBe(1);
    const sourceAfter = await db().booking.findUnique({ where: { id: source.data.bookingId } });
    if (!results[1].success) {
      expect(sourceAfter?.bookingDate).toEqual(dateObj);
      expect(sourceAfter?.slotTime).toBe("09:00");
      expect(sourceAfter?.people).toBe(1);
    }
    const aSession = await db().walletSession.findFirst({ where: { walletId: a.wallet.id } });
    expect(aSession?.bookingId).toBe(source.data.bookingId);
    const bSession = await db().walletSession.findFirst({ where: { walletId: b.wallet.id } });
    expect(bSession?.status).toBe(results[0].success ? "RESERVED" : "AVAILABLE");
  });

  it("C: serializes two production reschedules competing for the last seat", async () => {
    const base = await createStore("move-move");
    const a = await createCustomerWallet(base, "a");
    const b = await createCustomerWallet(base, "b");
    const sourceA = await actions.createBooking(createInput(base, a, "09:00"));
    const sourceB = await actions.createBooking(createInput(base, b, "11:00"));
    expect(sourceA.success && sourceB.success).toBe(true);
    if (!sourceA.success || !sourceB.success) return;

    const results = await startTogether(
      () => actions.updateBooking(sourceA.data.bookingId, { slotTime: "10:00" }),
      () => actions.updateBooking(sourceB.data.bookingId, { slotTime: "10:00" }),
    );
    expect(results.filter((result) => result.success)).toHaveLength(1);
    const bookings = await db().booking.findMany({
      where: { id: { in: [sourceA.data.bookingId, sourceB.data.bookingId] } },
      orderBy: { id: "asc" },
    });
    expect(bookings.filter((booking) => booking.slotTime === "10:00")).toHaveLength(1);
    expect(bookings.map((booking) => booking.slotTime).sort()).toEqual(expect.arrayContaining(["10:00"]));
    const sessions = await db().walletSession.findMany({ where: { wallet: { storeId: base.storeId } } });
    expect(sessions).toHaveLength(2);
    expect(new Set(sessions.map((session) => session.bookingId))).toEqual(
      new Set([sourceA.data.bookingId, sourceB.data.bookingId]),
    );
  });

  it("moves a production booking across both date and slot", async () => {
    const base = await createStore("cross-date-move", 2);
    const holder = await createCustomerWallet(base, "holder");
    // Match the suite's future booking day and wallet validity. A historical
    // date fails creation before the cross-date reschedule contract is tested.
    const sourceDate = date;
    const targetDate = "2099-01-12";
    const sourceDateObj = new Date(`${sourceDate}T00:00:00Z`);
    const targetDateObj = new Date(`${targetDate}T00:00:00Z`);
    const source = await actions.createBooking({
      ...createInput(base, holder, "10:00"),
      bookingDate: sourceDate,
    });
    expect(source.success, JSON.stringify(source)).toBe(true);
    if (!source.success) return;

    const reservedBefore = await db().walletSession.findFirstOrThrow({
      where: { bookingId: source.data.bookingId, status: "RESERVED" },
    });
    const activeWhere = {
      bookingStatus: { in: ["PENDING", "CONFIRMED"] },
    } satisfies Prisma.BookingWhereInput;
    expect(
      await db().booking.aggregate({
        where: {
          storeId: base.storeId,
          bookingDate: sourceDateObj,
          slotTime: "10:00",
          ...activeWhere,
        },
        _sum: { people: true },
      }),
    ).toMatchObject({ _sum: { people: 1 } });
    expect(
      await db().booking.aggregate({
        where: {
          storeId: base.storeId,
          bookingDate: targetDateObj,
          slotTime: "12:00",
          ...activeWhere,
        },
        _sum: { people: true },
      }),
    ).toMatchObject({ _sum: { people: null } });

    const result = await actions.updateBooking(source.data.bookingId, {
      bookingDate: targetDate,
      slotTime: "12:00",
    });
    expect(result.success).toBe(true);

    const moved = await db().booking.findUniqueOrThrow({
      where: { id: source.data.bookingId },
    });
    expect(moved.bookingDate).toEqual(targetDateObj);
    expect(moved.slotTime).toBe("12:00");

    const reservedAfter = await db().walletSession.findFirstOrThrow({
      where: { id: reservedBefore.id },
    });
    expect(reservedAfter.status).toBe("RESERVED");
    expect(reservedAfter.bookingId).toBe(source.data.bookingId);
    expect(
      await db().booking.aggregate({
        where: {
          storeId: base.storeId,
          bookingDate: sourceDateObj,
          slotTime: "10:00",
          ...activeWhere,
        },
        _sum: { people: true },
      }),
    ).toMatchObject({ _sum: { people: null } });
    expect(
      await db().booking.aggregate({
        where: {
          storeId: base.storeId,
          bookingDate: targetDateObj,
          slotTime: "12:00",
          ...activeWhere,
        },
        _sum: { people: true },
      }),
    ).toMatchObject({ _sum: { people: 1 } });
  });

  it("D: rolls back Booking, makeup links, credit state, wallet ledger, and cached counter", async () => {
    const base = await createStore("rollback", 4);
    const holder = await createCustomerWallet(base, "holder", { remaining: 2, ledger: 1 });
    const original = await db().booking.create({
      data: {
        id: `${base.prefix}_original`,
        storeId: base.storeId,
        customerId: holder.customer.id,
        bookingDate: new Date("2098-12-01T00:00:00Z"),
        slotTime: "10:00",
        bookingType: "PACKAGE_SESSION",
        bookingStatus: "NO_SHOW",
        people: 1,
      },
    });
    const credit = await db().makeupCredit.create({
      data: {
        id: `${base.prefix}_credit`,
        storeId: base.storeId,
        customerId: holder.customer.id,
        originalBookingId: original.id,
        expiredAt: expiryDate,
      },
    });
    boundary.createBookingCreatedEvent.mockClear();

    const result = await actions.createBooking(createInput(base, holder, "10:00", 3, true));
    expect(result.success).toBe(false);
    expect(await db().booking.count({ where: { storeId: base.storeId, id: { not: original.id } } })).toBe(0);
    expect(await db().bookingMakeupCredit.count({ where: { storeId: base.storeId } })).toBe(0);
    const creditAfter = await db().makeupCredit.findUnique({ where: { id: credit.id } });
    expect(creditAfter?.isUsed).toBe(false);
    const session = await db().walletSession.findFirst({ where: { walletId: holder.wallet.id } });
    expect(session?.status).toBe("AVAILABLE");
    expect(session?.bookingId).toBeNull();
    const wallet = await db().customerPlanWallet.findUnique({ where: { id: holder.wallet.id } });
    expect(wallet?.remainingSessions).toBe(2);
    expect(boundary.createBookingCreatedEvent).not.toHaveBeenCalled();

    const memberUser = await db().user.update({
      where: { id: `admin_${base.storeId}` },
      data: { role: "CUSTOMER" },
    });
    await db().customer.update({
      where: { id: holder.customer.id },
      data: { userId: memberUser.id, phone: "0912345678" },
    });
    boundary.requireSession.mockResolvedValue({
      ...memberUser,
      storeId: base.storeId,
      customerId: holder.customer.id,
    });
    const preferred = await db().customerPlanWallet.create({
      data: {
        storeId: base.storeId,
        customerId: holder.customer.id,
        planId: base.planId,
        purchasedPrice: 1000,
        totalSessions: 1,
        remainingSessions: 1,
        startDate: dateObj,
        expiryDate,
        sessions: { create: { sessionNo: 1, status: "AVAILABLE" } },
      },
    });
    const planOnly = await actions.createBooking({
      customerId: holder.customer.id,
      bookingDate: date,
      slotTime: "10:00",
      bookingType: "PACKAGE_SESSION",
      customerPlanWalletId: preferred.id,
      expectedMakeupCount: 0,
    });
    expect(planOnly.success, JSON.stringify(planOnly)).toBe(true);
    if (!planOnly.success) return;
    expect(await db().walletSession.findFirst({ where: { bookingId: planOnly.data.bookingId } })).toMatchObject({
      walletId: preferred.id,
      status: "RESERVED",
    });
    expect(await db().makeupCredit.findUnique({ where: { id: credit.id } })).toMatchObject({ isUsed: false });
    expect(await db().bookingMakeupCredit.count({ where: { bookingId: planOnly.data.bookingId } })).toBe(0);
  });

  it("E: allows same-customer split bookings while canonical capacity remains enforced", async () => {
    const splitBase = await createStore("same-customer-split", 5);
    const split = await createCustomerWallet(splitBase, "holder", { remaining: 5, ledger: 5 });
    expect((await actions.createBooking(createInput(splitBase, split, "10:00", 4))).success).toBe(true);
    expect((await actions.createBooking(createInput(splitBase, split, "10:00", 1))).success).toBe(true);
    const splitBookings = await db().booking.findMany({
      where: { storeId: splitBase.storeId, bookingDate: dateObj, slotTime: "10:00" },
    });
    expect(splitBookings).toHaveLength(2);
    expect(splitBookings.reduce((sum, booking) => sum + booking.people, 0)).toBe(5);
    expect(
      await db().walletSession.count({
        where: { walletId: split.wallet.id, status: "RESERVED", bookingId: { not: null } },
      }),
    ).toBe(5);

    const appendBase = await createStore("same-customer-append", 3);
    const append = await createCustomerWallet(appendBase, "holder", { remaining: 3, ledger: 3 });
    expect((await actions.createBooking(createInput(appendBase, append, "10:00", 1))).success).toBe(true);
    expect((await actions.createBooking(createInput(appendBase, append, "10:00", 2))).success).toBe(true);
    expect(
      await db().booking.aggregate({
        where: { storeId: appendBase.storeId, bookingDate: dateObj, slotTime: "10:00" },
        _sum: { people: true },
      }),
    ).toMatchObject({ _sum: { people: 3 } });

    const fullBase = await createStore("same-customer-full", 4);
    const full = await createCustomerWallet(fullBase, "holder", { remaining: 5, ledger: 5 });
    expect((await actions.createBooking(createInput(fullBase, full, "10:00", 4))).success).toBe(true);
    expect((await actions.createBooking(createInput(fullBase, full, "10:00", 1))).success).toBe(false);
    expect(await db().booking.count({ where: { storeId: fullBase.storeId } })).toBe(1);
    expect(await db().walletSession.count({ where: { walletId: full.wallet.id, status: "RESERVED" } })).toBe(4);

    const legacyBase = await createStore("legacy-capacity", 2);
    const legacy = await createCustomerWallet(legacyBase, "holder", { remaining: 2, ledger: 2 });
    await db().booking.create({
      data: {
        storeId: legacyBase.storeId,
        customerId: legacy.customer.id,
        bookingDate: dateObj,
        slotTime: "10:00:00",
        bookingType: "PACKAGE_SESSION",
        bookingStatus: "PENDING",
        people: 1,
      },
    });
    expect((await actions.createBooking(createInput(legacyBase, legacy, "10:00"))).success).toBe(true);
    expect((await actions.createBooking(createInput(legacyBase, legacy, "10:00"))).success).toBe(false);
    expect(
      await db().booking.aggregate({
        where: {
          storeId: legacyBase.storeId,
          bookingDate: dateObj,
          slotTime: { in: ["10:00", "10:00:00"] },
        },
        _sum: { people: true },
      }),
    ).toMatchObject({ _sum: { people: 2 } });
  });

  it("allows rescheduling beside the same customer's booking until capacity is full", async () => {
    const base = await createStore("same-customer-reschedule", 3);
    const holder = await createCustomerWallet(base, "holder", { remaining: 4, ledger: 4 });
    const target = await actions.createBooking(createInput(base, holder, "10:00", 1));
    const source = await actions.createBooking(createInput(base, holder, "09:00", 2));
    expect(target.success && source.success).toBe(true);
    if (!target.success || !source.success) return;

    expect((await actions.updateBooking(source.data.bookingId, { slotTime: "10:00" })).success).toBe(true);
    expect(
      await db().booking.aggregate({
        where: { storeId: base.storeId, bookingDate: dateObj, slotTime: "10:00" },
        _sum: { people: true },
      }),
    ).toMatchObject({ _sum: { people: 3 } });

    const overflow = await actions.createBooking(createInput(base, holder, "11:00", 1));
    expect(overflow.success).toBe(true);
    if (!overflow.success) return;
    const failedMove = await actions.updateBooking(overflow.data.bookingId, { slotTime: "10:00" });
    expect(failedMove.success).toBe(false);
    const unchanged = await db().booking.findUniqueOrThrow({ where: { id: overflow.data.bookingId } });
    expect(unchanged.slotTime).toBe("11:00");
    expect(unchanged.people).toBe(1);
    expect(await db().walletSession.count({ where: { bookingId: overflow.data.bookingId, status: "RESERVED" } })).toBe(1);
  });

  it("replays the same request without reallocating wallet sessions", async () => {
    const base = await createStore("idempotent-replay", 2);
    const holder = await createCustomerWallet(base, "holder", { remaining: 2, ledger: 2 });
    const input = createInput(base, holder, "10:00");
    const envelope = {
      requestKey: `${base.prefix}_request_0001`,
      source: "pg-integration",
    };

    const first = await actions.createBooking(input, envelope);
    expect(first.success).toBe(true);
    await db().customerPlanWallet.update({
      where: { id: holder.wallet.id },
      data: { remainingSessions: 0 },
    });
    await db().walletSession.updateMany({
      where: { walletId: holder.wallet.id, status: "AVAILABLE" },
      data: { status: "VOIDED" },
    });
    const second = await actions.createBooking(input, envelope);
    expect(second).toEqual(first);
    expect(await db().booking.count({ where: { storeId: base.storeId } })).toBe(1);
    expect(
      await db().walletSession.count({
        where: { walletId: holder.wallet.id, status: "RESERVED" },
      }),
    ).toBe(1);
    expect(boundary.createBookingCreatedEvent).toHaveBeenCalledTimes(1);
    expect(
      await db().bookingSubmission.findUniqueOrThrow({
        where: {
          storeId_requestKey: {
            storeId: base.storeId,
            requestKey: envelope.requestKey,
          },
        },
      }),
    ).toMatchObject({
      status: "SUCCEEDED",
      responseSchemaVersion: 1,
      attemptToken: null,
      leaseExpiresAt: null,
    });
  });

  it("lets only one parallel worker own the same request key", async () => {
    const base = await createStore("idempotent-parallel", 2);
    const holder = await createCustomerWallet(base, "holder", { remaining: 2, ledger: 2 });
    const input = createInput(base, holder, "10:00");
    const envelope = {
      requestKey: `${base.prefix}_request_0002`,
      source: "pg-integration",
    };

    const results = await startTogether(
      () => actions.createBooking(input, envelope),
      () => actions.createBooking(input, envelope),
    );
    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(results.filter((result) => !result.success)).toHaveLength(1);
    expect(results.find((result) => !result.success)).toMatchObject({
      success: false,
      error: expect.stringContaining("SUBMISSION_IN_PROGRESS"),
    });
    expect(await db().booking.count({ where: { storeId: base.storeId } })).toBe(1);
    expect(await db().bookingSubmission.count({ where: { storeId: base.storeId } })).toBe(1);
    expect(await db().walletSession.count({ where: { walletId: holder.wallet.id, status: "RESERVED" } })).toBe(1);
  });

  it("serializes parallel markCompleted calls for one reserved session", async () => {
    const base = await createStore("parallel-complete", 1);
    const holder = await createCustomerWallet(base, "holder", { remaining: 1, ledger: 1 });
    const created = await actions.createBooking(createInput(base, holder, "10:00"));
    expect(created.success, JSON.stringify(created)).toBe(true);
    if (!created.success) return;

    const staffUser = await db().user.create({
      data: { id: `${base.prefix}_staff_user`, name: "Completion test owner", role: "OWNER" },
    });
    const staff = await db().staff.create({
      data: {
        id: `${base.prefix}_staff`,
        userId: staffUser.id,
        storeId: base.storeId,
        displayName: "Completion test owner",
        isOwner: true,
      },
    });
    const completionUser = {
      id: staffUser.id,
      role: "OWNER",
      storeId: base.storeId,
      storeSlug: null,
      staffId: staff.id,
      customerId: null,
      email: null,
    };
    await db().booking.update({
      where: { id: created.data.bookingId },
      data: { revenueStaffId: staff.id },
    });
    boundary.requireSession.mockResolvedValue(completionUser);
    boundary.requireWritablePermission.mockResolvedValue(completionUser);

    const results = await startTogether(
      () => actions.markCompleted(created.data.bookingId),
      () => actions.markCompleted(created.data.bookingId),
    );
    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(results.filter((result) => !result.success)).toHaveLength(1);

    expect(await db().booking.findUniqueOrThrow({ where: { id: created.data.bookingId } }))
      .toMatchObject({ bookingStatus: "COMPLETED" });
    expect(await db().customerPlanWallet.findUniqueOrThrow({ where: { id: holder.wallet.id } }))
      .toMatchObject({ remainingSessions: 0 });
    expect(await db().walletSession.count({
      where: { walletId: holder.wallet.id, bookingId: created.data.bookingId, status: "COMPLETED" },
    })).toBe(1);
    expect(await db().transaction.count({
      where: { bookingId: created.data.bookingId, transactionType: "SESSION_DEDUCTION", status: "SUCCESS" },
    })).toBe(1);

    const replay = await actions.markCompleted(created.data.bookingId);
    expect(replay).toMatchObject({ success: false, error: "已標記為出席" });
    expect(await db().customerPlanWallet.findUniqueOrThrow({ where: { id: holder.wallet.id } }))
      .toMatchObject({ remainingSessions: 0 });
    expect(await db().walletSession.count({
      where: { walletId: holder.wallet.id, bookingId: created.data.bookingId, status: "COMPLETED" },
    })).toBe(1);
    expect(await db().transaction.count({
      where: { bookingId: created.data.bookingId, transactionType: "SESSION_DEDUCTION", status: "SUCCESS" },
    })).toBe(1);
  });

  it("fails closed on a malformed replay snapshot without creating another booking", async () => {
    const base = await createStore("malformed-replay", 2);
    const holder = await createCustomerWallet(base, "holder", { remaining: 2, ledger: 2 });
    const input = createInput(base, holder, "10:00");
    const envelope = {
      requestKey: `${base.prefix}_request_malformed`,
      source: "pg-integration",
    };
    const first = await actions.createBooking(input, envelope);
    expect(first.success).toBe(true);
    await db().bookingSubmission.update({
      where: {
        storeId_requestKey: {
          storeId: base.storeId,
          requestKey: envelope.requestKey,
        },
      },
      data: { responseSnapshot: { version: 1 } },
    });

    const replay = await actions.createBooking(input, envelope);
    expect(replay).toMatchObject({
      success: false,
      error: expect.stringContaining("系統錯誤"),
    });
    expect(await db().booking.count({ where: { storeId: base.storeId } })).toBe(1);
    expect(await db().walletSession.count({ where: { walletId: holder.wallet.id, status: "RESERVED" } })).toBe(1);
    expect(boundary.createBookingCreatedEvent).toHaveBeenCalledTimes(1);
  });

  it("rejects preferred-wallet mismatch before touching the second wallet", async () => {
    const base = await createStore("wallet-mismatch", 3);
    const holder = await createCustomerWallet(base, "holder", { remaining: 2, ledger: 2 });
    const walletB = await db().customerPlanWallet.create({
      data: {
        id: `${base.prefix}_wallet_b`,
        customerId: holder.customer.id,
        storeId: base.storeId,
        planId: base.planId,
        purchasedPrice: 1000,
        totalSessions: 1,
        remainingSessions: 1,
        startDate: new Date("2098-01-01T00:00:00Z"),
        expiryDate,
        sessions: {
          create: { id: `${base.prefix}_wallet_b_session`, sessionNo: 1 },
        },
      },
    });
    const requestKey = `${base.prefix}_request_0003`;
    const first = await actions.createBooking(createInput(base, holder, "10:00"), {
      requestKey,
    });
    expect(first.success).toBe(true);
    const mismatch = await actions.createBooking(
      { ...createInput(base, holder, "10:00"), customerPlanWalletId: walletB.id },
      { requestKey },
    );
    expect(mismatch).toMatchObject({
      success: false,
      error: expect.stringContaining("IDEMPOTENCY_KEY_REUSED"),
    });
    expect(await db().booking.count({ where: { storeId: base.storeId } })).toBe(1);
    expect(await db().walletSession.count({ where: { walletId: walletB.id, status: "RESERVED" } })).toBe(0);

    const differentKey = await actions.createBooking(
      { ...createInput(base, holder, "10:00"), customerPlanWalletId: walletB.id },
      { requestKey: `${base.prefix}_request_0003_b` },
    );
    expect(differentKey.success).toBe(true);
    expect(await db().booking.count({ where: { storeId: base.storeId } })).toBe(2);
    expect(await db().walletSession.count({ where: { walletId: walletB.id, status: "RESERVED" } })).toBe(1);
  });

  it("does not create a submission for an invalid preferred wallet", async () => {
    const base = await createStore("invalid-wallet", 2);
    const holder = await createCustomerWallet(base, "holder", { remaining: 2, ledger: 2 });
    const other = await createCustomerWallet(base, "other", { remaining: 1, ledger: 1 });
    const result = await actions.createBooking(
      { ...createInput(base, holder, "10:00"), customerPlanWalletId: other.wallet.id },
      { requestKey: `${base.prefix}_request_0004` },
    );
    expect(result.success).toBe(false);
    expect(await db().bookingSubmission.count({ where: { storeId: base.storeId } })).toBe(0);
    expect(await db().booking.count({ where: { storeId: base.storeId } })).toBe(0);
  });

  it("recovers an expired PROCESSING lease and replaces the stale attempt", async () => {
    const base = await createStore("expired-lease", 2);
    const holder = await createCustomerWallet(base, "holder", { remaining: 2, ledger: 2 });
    const input = createInput(base, holder, "10:00");
    const requestKey = `${base.prefix}_request_0005`;
    const actorUserId = `admin_${base.storeId}`;
    const { payloadHash } = buildBookingCreatePayloadHash({
      storeId: base.storeId,
      actorUserId,
      canonicalCustomerId: holder.customer.id,
      bookingType: input.bookingType,
      servicePlanId: input.servicePlanId,
      bookingDate: input.bookingDate,
      slotTime: input.slotTime,
      people: input.people,
      skipDutyCheck: input.skipDutyCheck,
      customerPlanWalletId: input.customerPlanWalletId,
    });
    await db().bookingSubmission.create({
      data: {
        storeId: base.storeId,
        requestKey,
        submissionType: "BOOKING_CREATE",
        payloadHash,
        actorUserId,
        canonicalCustomerId: holder.customer.id,
        attemptToken: "stale-attempt",
        leaseExpiresAt: new Date(Date.now() - 60_000),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    const result = await actions.createBooking(input, { requestKey });
    expect(result.success).toBe(true);
    expect(await db().booking.count({ where: { storeId: base.storeId } })).toBe(1);
    expect(
      await db().bookingSubmission.findUniqueOrThrow({
        where: { storeId_requestKey: { storeId: base.storeId, requestKey } },
      }),
    ).toMatchObject({
      status: "SUCCEEDED",
      attemptToken: null,
      leaseExpiresAt: null,
    });
  });
});
