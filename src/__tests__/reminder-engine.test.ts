/**
 * 提醒引擎 + Dashboard stats 測試（v3：daily next-day batch）
 *
 * 覆蓋驗收條件：
 *   - 每天 18:00 命中明天預約 → SENT
 *   - 今天預約不提醒
 *   - 後天預約不提醒
 *   - CANCELLED / NO_SHOW 不提醒
 *   - 未綁 LINE 不提醒
 *   - 重複執行不重複提醒（idempotent）
 *   - dashboard pending 18:00 前正確反映明日預約數
 *   - dashboard pending 18:00 後一律 0
 *   - SENT 從 pending 扣除
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ReminderChannel } from "@prisma/client";

// ── Test fixtures ──
const STORE_ID = "store-test";
const RULE_ID = "rule-1";
const BOOKING_ID = "booking-1";
const CUSTOMER_ID = "customer-1";
const LINE_USER_ID = "U1234567890";
const OTHER_STORE_ID = "store-other";

// ── In-memory stores ──
type BookingRow = {
  id: string;
  storeId: string;
  customerId: string;
  bookingDate: Date;
  slotTime: string;
  people: number;
  trialBookingChannel?: "LINE" | "MESSENGER" | null;
  bookingType?: "FIRST_TRIAL" | "PACKAGE_SESSION" | "SINGLE";
  bookingStatus: string;
  store: {
    slug: string;
    name: string;
  };
  customer: {
    id: string;
    name: string;
    lineUserId: string | null;
    lineLinkedAt: Date | null;
    lineLinkStatus: string;
    assignedStaff: { displayName: string } | null;
  };
};
type RuleRow = {
  id: string;
  storeId: string;
  name: string;
  triggerType: string;
  type: string;
  offsetMinutes: number | null;
  offsetDays: number;
  fixedTime: string | null;
  isEnabled: boolean;
  channel: ReminderChannel;
  templateId: string | null;
  createdAt: Date;
  updatedAt: Date;
  template: { body: string } | null;
};
type LogRow = {
  id: string;
  ruleId: string | null;
  bookingId: string | null;
  customerId: string;
  triggerAt: Date | null;
  status: string;
  storeId: string;
  createdAt: Date;
  sentAt: Date | null;
  templateId?: string | null;
  channel?: string;
  lineRoute?: "CENTRAL" | "STORE" | null;
  renderedBody?: string | null;
  errorMessage?: string | null;
};

let bookings: BookingRow[] = [];
let rules: RuleRow[] = [];
let messageLogs: LogRow[] = [];
let centralRecipientOverrides = new Map<string, {
  status: string;
  deliverable: boolean;
  recipientLineUserId: string | null;
}>();
let shopConfigPresentation: { address: string | null; mapUrl: string | null } | null = {
  address: "302 新竹縣竹北市中崙里科大一路 80 號",
  mapUrl: "https://maps.example.com/test-shop",
};
let packageCardReminderSettings = new Map<string, string>();
const bookingReminderEnabledSettings = new Map<string, string>();
const mockHasStoreFeature = vi.fn();
const sendMessengerUtilityReminderMock = vi.fn();
const checkReminderSendLimitMock = vi.fn();

// ── Mock Prisma P2002 error class ──
class MockPrismaError extends Error {
  code: string;
  clientVersion = "test";
  constructor(message: string, opts: { code: string }) {
    super(message);
    this.code = opts.code;
    this.name = "PrismaClientKnownRequestError";
  }
}

vi.mock("@prisma/client", () => ({
  Prisma: { PrismaClientKnownRequestError: MockPrismaError },
}));

// ── Mock prisma client ──
const mockPrisma = {
  $queryRaw: vi.fn(async () => [] as Array<{ service: string; status: string }>),
  messageTemplate: {
    findUnique: vi.fn(async (args: { where: { id: string; storeId?: string } }) => {
      if (args.where.id.startsWith("booking-reminder-enabled:")) {
        const body = bookingReminderEnabledSettings.get(args.where.id);
        return body ? { body } : null;
      }
      const body = packageCardReminderSettings.get(args.where.storeId ?? "");
      return body ? { body } : null;
    }),
  },
  reminderRule: {
    findMany: vi.fn(async (args: { where?: Record<string, unknown> }) => {
      const where = args.where ?? {};
      return rules.filter((r) => {
        if (where.isEnabled !== undefined && r.isEnabled !== where.isEnabled) return false;
        if (where.storeId && r.storeId !== where.storeId) return false;
        return true;
      });
    }),
    count: vi.fn(async (args: { where?: Record<string, unknown> }) => {
      const where = args.where ?? {};
      return rules.filter((r) => {
        if (where.isEnabled !== undefined && r.isEnabled !== where.isEnabled) return false;
        if (where.storeId && r.storeId !== where.storeId) return false;
        return true;
      }).length;
    }),
  },
  booking: {
    findMany: vi.fn(async (args: { where?: Record<string, unknown> }) => {
      const where = args.where ?? {};
      return bookings.filter((b) => {
        if (where.storeId && b.storeId !== where.storeId) return false;
        const statusFilter = where.bookingStatus as { in?: string[] } | undefined;
        if (statusFilter?.in && !statusFilter.in.includes(b.bookingStatus)) return false;
        const dateFilter = where.bookingDate;
        if (dateFilter instanceof Date) {
          if (b.bookingDate.getTime() !== dateFilter.getTime()) return false;
        } else if (typeof dateFilter === "object" && dateFilter !== null) {
          const r = dateFilter as { gte?: Date; lte?: Date };
          if (r.gte && b.bookingDate < r.gte) return false;
          if (r.lte && b.bookingDate > r.lte) return false;
        }
        const customerFilter = where.customer as
          | { lineLinkStatus?: string; lineUserId?: { not: null } }
          | undefined;
        if (customerFilter?.lineLinkStatus && b.customer.lineLinkStatus !== customerFilter.lineLinkStatus) {
          return false;
        }
        if (customerFilter?.lineUserId?.not !== undefined && b.customer.lineUserId === null) {
          return false;
        }
        return true;
      });
    }),
  },
  messageLog: {
    findFirst: vi.fn(async (args: { where?: Record<string, unknown> }) => {
      const where = args.where ?? {};
      return (
        messageLogs.find((l) => {
          if (where.ruleId && l.ruleId !== where.ruleId) return false;
          if (where.bookingId && l.bookingId !== where.bookingId) return false;
          if (where.triggerAt instanceof Date) {
            if (!l.triggerAt || l.triggerAt.getTime() !== where.triggerAt.getTime()) return false;
          }
          const statusFilter = where.status as string | { in?: string[] } | undefined;
          if (typeof statusFilter === "string" && l.status !== statusFilter) return false;
          if (typeof statusFilter === "object" && statusFilter?.in && !statusFilter.in.includes(l.status)) {
            return false;
          }
          return true;
        }) ?? null
      );
    }),
    create: vi.fn(async ({ data }: { data: Partial<LogRow> }) => {
      if (data.id && messageLogs.some(row => row.id === data.id)) {
        throw new MockPrismaError("Unique constraint failed", { code: "P2002" });
      }
      // 模擬 partial unique：只有成功發送需要防重，FAILED 可重試。
      if (data.ruleId && data.bookingId && data.status === "SENT") {
        const dup = messageLogs.find(
          (l) =>
            l.status === "SENT" &&
            l.ruleId === data.ruleId &&
            l.bookingId === data.bookingId &&
            l.triggerAt &&
            data.triggerAt &&
            l.triggerAt.getTime() === data.triggerAt.getTime(),
        );
        if (dup) {
          throw new MockPrismaError("Unique constraint failed", { code: "P2002" });
        }
      }
      const row: LogRow = {
        id: data.id ?? `log-${messageLogs.length + 1}`,
        ruleId: data.ruleId ?? null,
        bookingId: data.bookingId ?? null,
        customerId: data.customerId!,
        triggerAt: data.triggerAt ?? null,
        status: data.status!,
        storeId: data.storeId!,
        sentAt: data.sentAt ?? null,
        createdAt: new Date(),
        templateId: data.templateId ?? null,
        channel: data.channel ?? "LINE",
        lineRoute: data.lineRoute ?? null,
        renderedBody: data.renderedBody ?? null,
        errorMessage: data.errorMessage ?? null,
      };
      messageLogs.push(row);
      return row;
    }),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<LogRow> }) => {
      const row = messageLogs.find(log => log.id === where.id);
      if (!row) throw new Error("MessageLog missing");
      Object.assign(row, data);
      return row;
    }),
    count: vi.fn(async (args: { where?: Record<string, unknown> }) => {
      const where = args.where ?? {};
      return messageLogs.filter((l) => {
        if (where.status && l.status !== where.status) return false;
        if (where.storeId && l.storeId !== where.storeId) return false;
        if (where.customerId && l.customerId !== where.customerId) return false;
        if (where.channel && (l.channel ?? "LINE") !== where.channel) return false;
        if (where.lineRoute && l.lineRoute !== where.lineRoute) return false;
        const errorFilter = where.errorMessage as { startsWith?: string } | undefined;
        if (errorFilter?.startsWith && !l.errorMessage?.toLowerCase().startsWith(errorFilter.startsWith.toLowerCase())) {
          return false;
        }
        const sentAtFilter = where.sentAt as { gte?: Date; lt?: Date; lte?: Date } | undefined;
        if (sentAtFilter) {
          if (sentAtFilter.gte && (!l.sentAt || l.sentAt < sentAtFilter.gte)) return false;
          if (sentAtFilter.lt && (!l.sentAt || l.sentAt >= sentAtFilter.lt)) return false;
          if (sentAtFilter.lte && (!l.sentAt || l.sentAt > sentAtFilter.lte)) return false;
        }
        const createdAtFilter = where.createdAt as { gte?: Date; lte?: Date } | undefined;
        if (createdAtFilter) {
          if (createdAtFilter.gte && l.createdAt < createdAtFilter.gte) return false;
          if (createdAtFilter.lte && l.createdAt > createdAtFilter.lte) return false;
        }
        return true;
      }).length;
    }),
    findMany: vi.fn(async (args: { where?: Record<string, unknown>; distinct?: string[] }) => {
      const where = args.where ?? {};
      const matches = messageLogs.filter((l) => {
        if (where.ruleId && l.ruleId !== where.ruleId) return false;
        if (where.status && l.status !== where.status) return false;
        if (where.triggerAt instanceof Date) {
          if (!l.triggerAt || l.triggerAt.getTime() !== where.triggerAt.getTime()) return false;
        }
        const bookingIdFilter = where.bookingId as { in?: string[] } | undefined;
        if (bookingIdFilter?.in && (!l.bookingId || !bookingIdFilter.in.includes(l.bookingId))) {
          return false;
        }
        const storeId = where.storeId as string | undefined;
        if (storeId && l.storeId !== storeId) return false;
        const sentAtFilter = where.sentAt as { gte?: Date; lt?: Date; lte?: Date } | undefined;
        if (sentAtFilter) {
          if (sentAtFilter.gte && (!l.sentAt || l.sentAt < sentAtFilter.gte)) return false;
          if (sentAtFilter.lt && (!l.sentAt || l.sentAt >= sentAtFilter.lt)) return false;
          if (sentAtFilter.lte && (!l.sentAt || l.sentAt > sentAtFilter.lte)) return false;
        }
        return true;
      });
      if (!args.distinct?.length) return matches;
      const seen = new Set<string>();
      return matches.filter((row) => {
        const key = args.distinct!.map((field) => {
          const value = row[field as keyof LogRow];
          return value instanceof Date ? value.toISOString() : String(value);
        }).join(":");
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }),
  },
  store: {
    findUnique: vi.fn(async () => null), // null = 跳過 usage gate
  },
  shopConfig: {
    findUnique: vi.fn(async () => shopConfigPresentation),
  },
};

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

vi.mock("@/server/services/central-line-recipient-loader", () => ({
  resolveCentralLineRecipientsForCustomers: async (customerIds: string[]) =>
    new Map(
      customerIds.map((customerId) => {
        const override = centralRecipientOverrides.get(customerId);
        if (override) return [customerId, override];
        return [
          customerId,
          { status: "NO_CENTRAL_LINE", deliverable: false, recipientLineUserId: null },
        ];
      }),
    ),
}));

// ── Mock LINE & 其他依賴 ──
const pushMessageMock = vi.fn(
  async (
    storeId: string,
    lineUserId: string,
    messages: unknown[],
    _retryKey?: string,
    _eventCreatedAt?: Date,
  ): Promise<{
    success: boolean;
    error?: string;
    httpStatus?: number;
    deliveryAttempted?: false;
    errorType?: "line_api_rejected";
  }> => {
    void storeId;
    void lineUserId;
    void messages;
    void _retryKey;
    void _eventCreatedAt;
    return { success: true };
  },
);
const pushSteamButlerMessageMock = vi.fn(
  async (
    lineUserId: string,
    messages: unknown[],
    _retryKey?: string,
    _eventCreatedAt?: Date,
  ): Promise<{
    success: boolean;
    error?: string;
    httpStatus?: number;
    errorType?: "line_api_rejected";
  }> => {
    void lineUserId;
    void messages;
    void _retryKey;
    void _eventCreatedAt;
    return { success: true };
  },
);
const probeSteamButlerLineRecipientMock = vi.fn(
  async (): Promise<{ status: "COMPATIBLE" | "INCOMPATIBLE" | "UNAVAILABLE"; httpStatus?: number }> => ({
    status: "COMPATIBLE",
  }),
);
vi.mock("@/lib/line", () => ({
  pushMessage: (...args: Parameters<typeof pushMessageMock>) => pushMessageMock(...args),
  pushSteamButlerMessage: (...args: Parameters<typeof pushSteamButlerMessageMock>) => pushSteamButlerMessageMock(...args),
  probeStoreLineRecipient: vi.fn(async () => ({ status: "COMPATIBLE" })),
  probeSteamButlerLineRecipient: () => probeSteamButlerLineRecipientMock(),
  renderTemplate: (body: string) => body,
}));
vi.mock("@/lib/shop-config", () => ({
  getShopConfig: async () => ({ shopName: "Test Shop" }),
}));
vi.mock("@/lib/usage-gate", () => ({
  checkReminderSendLimit: (...args: unknown[]) => checkReminderSendLimitMock(...args),
}));
vi.mock("@/lib/feature-gate", () => ({
  hasStoreFeature: (...args: unknown[]) => mockHasStoreFeature(...args),
}));
vi.mock("@/lib/base-url", () => ({
  deriveBaseUrl: () => "https://test.example.com",
}));
vi.mock("@/server/services/messenger-utility-reminder", () => ({
  sendMessengerUtilityReminder: (...args: unknown[]) => sendMessengerUtilityReminderMock(...args),
}));
vi.mock("@/lib/session", () => ({
  requireStaffSession: async () => ({
    id: "user-1",
    role: "OWNER",
    storeId: STORE_ID,
  }),
}));
vi.mock("@/lib/manager-visibility", () => ({
  getStoreFilter: () => ({ storeId: STORE_ID }),
}));
vi.mock("@/lib/store", () => ({
  getActiveStoreForRead: async () => STORE_ID,
  validateStoreAccess: async (_user: unknown, requestedStoreId: string) => requestedStoreId,
}));

async function loadModules() {
  const engine = await import("@/server/reminder-engine");
  const reminderQueries = await import("@/server/queries/reminder");
  return { engine, reminderQueries };
}

// ── Helpers ──

/** 建立一個 PENDING booking（指定 bookingDate） */
function makeBooking(opts: {
  id?: string;
  storeId?: string;
  customerId?: string;
  bookingDate: Date;
  slotTime?: string;
  status?: string;
  hasLine?: boolean;
  channel?: "LINE" | "MESSENGER";
  bookingType?: "FIRST_TRIAL" | "PACKAGE_SESSION" | "SINGLE";
}): BookingRow {
  return {
    id: opts.id ?? BOOKING_ID,
    storeId: opts.storeId ?? STORE_ID,
    customerId: opts.customerId ?? CUSTOMER_ID,
    bookingDate: opts.bookingDate,
    slotTime: opts.slotTime ?? "14:00",
    people: 1,
    trialBookingChannel: opts.channel ?? null,
    bookingType: opts.bookingType ?? "SINGLE",
    bookingStatus: opts.status ?? "CONFIRMED",
    store: {
      slug: opts.storeId ?? STORE_ID,
      name: "Test Shop",
    },
    customer: {
      id: opts.customerId ?? CUSTOMER_ID,
      name: "Alice",
      lineUserId: opts.hasLine === false ? null : LINE_USER_ID,
      lineLinkedAt: new Date("2026-01-01T00:00:00.000Z"),
      lineLinkStatus: opts.hasLine === false ? "UNLINKED" : "LINKED",
      assignedStaff: { displayName: "Bob" },
    },
  };
}

function makeRule(opts: { id?: string; storeId?: string; name?: string } = {}): RuleRow {
  return {
    id: opts.id ?? RULE_ID,
    storeId: opts.storeId ?? STORE_ID,
    name: opts.name ?? "預約前一天 18:00 提醒",
    triggerType: "BEFORE_BOOKING_1D",
    type: "fixed",
    offsetMinutes: null,
    offsetDays: 1,
    fixedTime: "18:00",
    isEnabled: true,
    channel: "LINE" as ReminderChannel,
    templateId: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    template: null,
  };
}

beforeEach(() => {
  vi.stubEnv("BOOKING_PARTICIPANTS_ENABLED", "false");
  mockPrisma.$queryRaw.mockResolvedValue([]);
  process.env.TRIAL_BOOKING_ACTION_SECRET = "test-only-trial-booking-secret";
  bookings = [];
  rules = [];
  messageLogs = [];
  centralRecipientOverrides = new Map();
  packageCardReminderSettings = new Map();
  bookingReminderEnabledSettings.clear();
  shopConfigPresentation = {
    address: "302 新竹縣竹北市中崙里科大一路 80 號",
    mapUrl: "https://maps.example.com/test-shop",
  };
  mockPrisma.shopConfig.findUnique.mockClear();
  pushMessageMock.mockClear();
  pushMessageMock.mockResolvedValue({ success: true });
  pushSteamButlerMessageMock.mockClear();
  pushSteamButlerMessageMock.mockResolvedValue({ success: true });
  probeSteamButlerLineRecipientMock.mockClear();
  probeSteamButlerLineRecipientMock.mockResolvedValue({ status: "COMPATIBLE" });
  // Reset call records on prisma mocks（讓 not.toHaveBeenCalled() 斷言可靠）
  mockPrisma.reminderRule.findMany.mockClear();
  mockPrisma.reminderRule.count.mockClear();
  mockPrisma.booking.findMany.mockClear();
  mockPrisma.messageLog.findFirst.mockClear();
  mockPrisma.messageLog.create.mockClear();
  mockPrisma.messageLog.update.mockClear();
  mockPrisma.messageLog.count.mockClear();
  mockPrisma.messageLog.findMany.mockClear();
  mockPrisma.store.findUnique.mockClear();
  mockPrisma.store.findUnique.mockResolvedValue(null);
  mockHasStoreFeature.mockClear();
  mockHasStoreFeature.mockResolvedValue(true);
  sendMessengerUtilityReminderMock.mockClear();
  sendMessengerUtilityReminderMock.mockResolvedValue({ code: "SENT", quotaConsumed: true });
  checkReminderSendLimitMock.mockClear();
  checkReminderSendLimitMock.mockReturnValue({ allowed: true, current: 0, limit: 1000 });
  vi.useFakeTimers();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

// ============================================================
// runReminders — daily next-day batch
// ============================================================

describe("runReminders (daily next-day batch)", () => {
  it("額度矩陣：自動提醒完整鍵去重，手動／測試訊息逐筆計算", async () => {
    const { engine } = await loadModules();
    const triggerAt = new Date("2026-05-10T10:00:00.000Z");
    expect(engine.countReminderQuotaUsage([
      // Same automatic Messenger delivery retried twice: one charge.
      { id: "m1", ruleId: RULE_ID, bookingId: "b1", triggerAt, channel: "MESSENGER" },
      { id: "m2", ruleId: RULE_ID, bookingId: "b1", triggerAt, channel: "MESSENGER" },
      // LINE is a separate delivered message even with the same automatic key.
      { id: "l1", ruleId: RULE_ID, bookingId: "b1", triggerAt, channel: "LINE" },
      // Incomplete manual/test keys never collapse into each other.
      { id: "manual-1", ruleId: null, bookingId: null, triggerAt: null, channel: "LINE" },
      { id: "manual-2", ruleId: null, bookingId: null, triggerAt: null, channel: "LINE" },
      { id: "test-1", ruleId: RULE_ID, bookingId: null, triggerAt, channel: "LINE" },
    ])).toBe(5);
  });

  it("月初 00:00–07:59 以台灣月份查詢共用提醒額度", async () => {
    vi.setSystemTime(new Date("2026-06-30T16:30:00.000Z")); // 7/1 00:30 TW
    mockPrisma.store.findUnique.mockResolvedValue({
      id: STORE_ID, slug: "store-test", plan: "BASIC",
      maxStaffOverride: null, maxCustomersOverride: null,
      maxMonthlyBookingsOverride: null, maxMonthlyReportsOverride: null,
      maxReminderSendsOverride: null, maxStoresOverride: null,
    } as never);
    bookings.push(makeBooking({ bookingDate: new Date("2026-07-02T00:00:00.000Z"), hasLine: true, channel: "LINE" }));
    rules.push(makeRule());

    const { engine } = await loadModules();
    await engine.runReminders();

    expect(mockPrisma.messageLog.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        sentAt: {
          gte: new Date("2026-06-30T16:00:00.000Z"),
          lt: new Date("2026-07-31T16:00:00.000Z"),
        },
      }),
    }));
  });

  it("台灣月底最後一毫秒仍屬本月，次月 00:00 排除", async () => {
    const { engine } = await loadModules();
    expect(engine.taiwanReminderMonthRange(new Date("2026-07-31T15:59:59.999Z"))).toEqual({
      start: new Date("2026-06-30T16:00:00.000Z"),
      end: new Date("2026-07-31T16:00:00.000Z"),
    });
  });

  it("命中：明天 (TW) 的有效預約 → SENT，triggerAt = 今天 18:00 TW", async () => {
    // now = 5/11 12:00 TW = 5/11 04:00 UTC（假設 cron 提早觸發）
    vi.setSystemTime(new Date("2026-05-11T04:00:00.000Z"));
    bookings.push(
      makeBooking({
        bookingDate: new Date("2026-05-12T00:00:00.000Z"), // 明天
        slotTime: "14:00",
      }),
    );
    rules.push(makeRule());

    const { engine } = await loadModules();
    const result = await engine.runReminders();
    expect(result.sent).toBe(1);
    expect(result.failed).toBe(0);
    expect(messageLogs).toHaveLength(1);
    expect(messageLogs[0].status).toBe("SENT");
    expect(messageLogs[0].lineRoute).toBe("STORE");
    // triggerAt = 今天 18:00 TW = 今天 10:00 UTC
    expect(messageLogs[0].triggerAt?.toISOString()).toBe("2026-05-11T10:00:00.000Z");
    expect(pushMessageMock).toHaveBeenCalledTimes(1);
    expect(pushMessageMock).toHaveBeenCalledWith(STORE_ID, LINE_USER_ID, [
      expect.objectContaining({ type: "flex" }),
    ], expect.any(String), expect.any(Date));
    expect(JSON.stringify(pushMessageMock.mock.calls[0]?.[2]?.[0])).toContain(
      "請記得準時到店。",
    );
  });

  it("方案與首次體驗提醒可獨立關閉，互不影響", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00.000Z"));
    bookings.push(
      makeBooking({
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
        bookingType: "PACKAGE_SESSION",
      }),
      makeBooking({
        id: "trial-booking",
        customerId: "trial-customer",
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
        bookingType: "FIRST_TRIAL",
      }),
    );
    rules.push({
      ...makeRule(),
    });
    bookingReminderEnabledSettings.set(
      `booking-reminder-enabled:package:${STORE_ID}`,
      "disabled",
    );

    const { engine } = await loadModules();
    const result = await engine.runReminders();

    expect(result).toMatchObject({ sent: 1, skipped: 1, failed: 0 });
    expect(result.details).toContainEqual(expect.objectContaining({
      bookingId: BOOKING_ID,
      status: "SKIPPED",
      error: "PACKAGE_REMINDER_DISABLED",
    }));
    expect(pushMessageMock).toHaveBeenCalledTimes(1);
  });

  it("方案預約於前一日 18:00 使用正式 Flex 卡且不帶測試標示", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00.000Z"));
    bookings.push(makeBooking({
      bookingDate: new Date("2026-05-12T00:00:00.000Z"),
      bookingType: "PACKAGE_SESSION",
    }));
    rules.push({
      ...makeRule(),
      templateId: "scheduled-template",
      template: { body: "正式排程自訂提醒" },
    });
    packageCardReminderSettings.set(STORE_ID, "請提前五分鐘到店。");

    const { engine } = await loadModules();
    await expect(engine.runReminders()).resolves.toMatchObject({ sent: 1, failed: 0 });

    const message = pushMessageMock.mock.calls[0]?.[2]?.[0] as {
      type: string;
      altText: string;
      contents: {
        header: { contents: Array<{ text?: string }> };
        body: { contents: Array<{ text?: string; contents?: Array<{ text?: string }> }> };
        footer: { contents: Array<{ action: { label: string; uri: string } }> };
      };
    };
    expect(message.type).toBe("flex");
    expect(message.altText).not.toContain("測試提醒");
    expect(message.contents.header.contents).toHaveLength(1);
    expect(message.contents.body.contents.flatMap((item) =>
      item.contents?.map((child) => child.text) ?? [item.text],
    )).toEqual(expect.arrayContaining([
      "Alice 您好",
      "日期時間",
      "2026-05-12 14:00",
      "店名",
      "Test Shop",
      "預約項目",
      "方案預約",
      "服務時間",
      "45 分鐘",
      "地址",
      "302 新竹縣竹北市中崙里科大一路 80 號",
    ]));
    expect(cardButtons(message.contents.footer.contents).map((button) => button.action.label)).toEqual([
      "開啟 Google Maps 導航",
      "改時段",
      "取消前往",
    ]);
    expect(JSON.stringify(message)).toContain("請提前五分鐘到店。");
    expect(JSON.stringify(message)).not.toContain("正式排程自訂提醒");
    expect(messageLogs[0]?.renderedBody).toBe("正式排程自訂提醒");
    expect(cardButtons(message.contents.footer.contents)[1]?.action.uri).toContain(
      "/s/store-test/my-bookings/booking-1/reschedule",
    );
    expect(cardButtons(message.contents.footer.contents)[2]?.action.uri).toContain(
      "/s/store-test/my-bookings/booking-1/cancel",
    );
    expect(messageLogs).toHaveLength(1);
    expect(messageLogs[0]).toMatchObject({
      ruleId: RULE_ID,
      bookingId: BOOKING_ID,
      status: "SENT",
    });
  });

  it("分店未設定地址或地圖時不顯示其他分店資料與導航按鈕", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00.000Z"));
    shopConfigPresentation = { address: null, mapUrl: null };
    bookings.push(makeBooking({
      bookingDate: new Date("2026-05-12T00:00:00.000Z"),
      bookingType: "SINGLE",
    }));
    rules.push(makeRule());

    const { engine } = await loadModules();
    await expect(engine.runReminders()).resolves.toMatchObject({ sent: 1, failed: 0 });

    const message = pushMessageMock.mock.calls[0]?.[2]?.[0] as {
      contents: {
        body: { contents: Array<{ text?: string; contents?: Array<{ text?: string }> }> };
        footer: { contents: Array<{ action: { label: string } }> };
      };
    };
    const bodyText = JSON.stringify(message.contents.body);
    expect(bodyText).not.toContain("302 新竹縣竹北市");
    expect(cardButtons(message.contents.footer.contents).map((button) => button.action.label)).toEqual([
      "改時段",
      "取消前往",
    ]);
  });

  it("體驗預約以蒸管家單張 Flex 卡顯示資訊與管理按鈕", async () => {
    vi.setSystemTime(new Date("2026-05-11T04:00:00.000Z"));
    bookings.push(makeBooking({
      bookingDate: new Date("2026-05-12T00:00:00.000Z"),
      bookingType: "FIRST_TRIAL",
    }));
    rules.push(makeRule());

    const { engine } = await loadModules();
    await expect(engine.runReminders()).resolves.toMatchObject({ sent: 1, failed: 0 });

    const message = pushMessageMock.mock.calls[0]?.[2]?.[0] as {
      type: string;
      contents: {
        body: { contents: Array<{ text?: string; contents?: Array<{ text?: string }> }> };
        footer: { contents: Array<{ action: { label: string; uri: string } }> };
      };
    };
    expect(message.type).toBe("flex");
    expect(message.contents.body.contents[0]?.text).toBe("Alice 您好");
    expect(message.contents.body.contents[2]?.contents?.map((item) => item.text)).toEqual(["日期時間", "2026-05-12 14:00"]);
    expect(message.contents.body.contents[3]?.contents?.map((item) => item.text)).toEqual(["店名", "Test Shop"]);
    expect(message.contents.body.contents[4]?.contents?.map((item) => item.text)).toEqual(["預約項目", "首次體驗"]);
    expect(cardButtons(message.contents.footer.contents).map((button) => button.action.label)).toEqual([
      "開啟 Google Maps 導航",
      "確認會到",
      "需要改期",
      "取消預約",
    ]);
    expect(cardButtons(message.contents.footer.contents)[0]?.action.uri).toBe(
      "https://maps.example.com/test-shop",
    );
    for (const button of cardButtons(message.contents.footer.contents).slice(1)) {
      expect(button.action.uri).toContain("/trial-booking/manage?token=");
    }
    expect(cardButtons(message.contents.footer.contents).slice(1).map((button) => new URL(button.action.uri).searchParams.get("action"))).toEqual([
      "confirm",
      "reschedule",
      "cancel",
    ]);
  });

  it("原始體驗已選方案時，正式提醒與紀錄都顯示方案，仍保留原預約的安全連結", async () => {
    vi.stubEnv("BOOKING_PARTICIPANTS_ENABLED", "true");
    mockPrisma.$queryRaw.mockResolvedValue([{ service: "PACKAGE_SESSION", status: "PENDING" }]);
    vi.setSystemTime(new Date("2026-05-11T04:00:00.000Z"));
    bookings.push(makeBooking({ bookingDate: new Date("2026-05-12T00:00:00.000Z"), bookingType: "FIRST_TRIAL" }));
    rules.push(makeRule());
    const { engine } = await loadModules();
    await expect(engine.runReminders()).resolves.toMatchObject({ sent: 1, failed: 0 });
    const message = JSON.stringify(pushMessageMock.mock.calls[0]?.[2]);
    expect(message).toContain("方案預約");
    expect(message).not.toContain("首次體驗");
    expect(message).toContain("/trial-booking/manage?token=");
    expect(messageLogs[0].renderedBody).toContain("方案預約");
    expect(messageLogs[0].renderedBody).not.toContain("體驗預約");
  });

  it("Flex 被 LINE 明確拒絕時只降級一次文字提醒，且只寫一筆成功紀錄", async () => {
    vi.setSystemTime(new Date("2026-05-11T04:00:00.000Z"));
    bookings.push(makeBooking({
      bookingDate: new Date("2026-05-12T00:00:00.000Z"),
      bookingType: "FIRST_TRIAL",
    }));
    rules.push(makeRule());
    pushMessageMock
      .mockResolvedValueOnce({
        success: false,
        error: "LINE API 400: invalid Flex payload",
        httpStatus: 400,
        errorType: "line_api_rejected",
      })
      .mockResolvedValueOnce({ success: true });

    const { engine } = await loadModules();
    await expect(engine.runReminders()).resolves.toMatchObject({ sent: 1, failed: 0 });

    expect(pushMessageMock).toHaveBeenCalledTimes(2);
    expect(pushMessageMock.mock.calls[0]?.[2]?.[0]).toMatchObject({ type: "flex" });
    expect(pushMessageMock.mock.calls[1]?.[2]).toEqual([
      { type: "text", text: expect.stringContaining("請開啟以下安全連結") },
    ]);
    expect(pushMessageMock.mock.calls[1]?.[2]?.[0]).toMatchObject({
      text: expect.stringContaining("/trial-booking/manage?token="),
    });
    expect(messageLogs).toHaveLength(1);
    expect(messageLogs[0]).toMatchObject({ status: "SENT" });
  });

  it("line_reminder 未授權時 → SKIPPED，不發 LINE並寫入稽核紀錄", async () => {
    vi.setSystemTime(new Date("2026-05-11T04:00:00.000Z"));
    mockHasStoreFeature.mockResolvedValueOnce(false);
    bookings.push(
      makeBooking({
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
      }),
    );
    rules.push(makeRule());

    const { engine } = await loadModules();
    const result = await engine.runReminders();

    expect(mockHasStoreFeature).toHaveBeenCalledWith(STORE_ID, "line_reminder");
    expect(result.total).toBe(1);
    expect(result.sent).toBe(0);
    expect(result.skipped).toBe(1);
    expect(result.details).toContainEqual({
      customerId: CUSTOMER_ID,
      bookingId: BOOKING_ID,
      ruleName: "預約前一天 18:00 提醒",
      status: "SKIPPED",
      error: "Feature not enabled",
    });
    expect(pushMessageMock).not.toHaveBeenCalled();
    expect(pushSteamButlerMessageMock).not.toHaveBeenCalled();
    expect(messageLogs).toHaveLength(1);
    expect(messageLogs[0]).toMatchObject({
      status: "SKIPPED",
      errorMessage: "Feature not enabled",
    });
  });

  it("某店 line_reminder 關閉不影響其他店發送", async () => {
    vi.setSystemTime(new Date("2026-05-11T04:00:00.000Z"));
    mockHasStoreFeature.mockImplementation(async (storeId: string) => storeId !== STORE_ID);
    bookings.push(
      makeBooking({
        id: "booking-disabled",
        storeId: STORE_ID,
        customerId: "customer-disabled",
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
      }),
      makeBooking({
        id: "booking-enabled",
        storeId: OTHER_STORE_ID,
        customerId: "customer-enabled",
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
      }),
    );
    rules.push(
      makeRule({ id: "rule-disabled", storeId: STORE_ID, name: "關閉店提醒" }),
      makeRule({ id: "rule-enabled", storeId: OTHER_STORE_ID, name: "開啟店提醒" }),
    );

    const { engine } = await loadModules();
    const result = await engine.runReminders();

    expect(result.total).toBe(2);
    expect(result.sent).toBe(1);
    expect(result.skipped).toBe(1);
    expect(pushMessageMock).toHaveBeenCalledTimes(1);
    expect(pushMessageMock).toHaveBeenCalledWith(OTHER_STORE_ID, LINE_USER_ID, [
      expect.objectContaining({ type: "flex" }),
    ], expect.any(String), expect.any(Date));
    expect(messageLogs).toHaveLength(2);
    expect(messageLogs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          storeId: STORE_ID,
          status: "SKIPPED",
          errorMessage: "Feature not enabled",
        }),
        expect.objectContaining({
          storeId: OTHER_STORE_ID,
          status: "SENT",
        }),
      ]),
    );
    expect(result.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          bookingId: "booking-disabled",
          status: "SKIPPED",
          error: "Feature not enabled",
        }),
        expect.objectContaining({
          bookingId: "booking-enabled",
          status: "SENT",
        }),
      ]),
    );
  });

  it("Messenger 排程提醒與 LINE PR 隔離，不呼叫正式發送服務", async () => {
    vi.setSystemTime(new Date("2026-05-11T04:00:00.000Z"));
    mockHasStoreFeature.mockResolvedValue(false);
    bookings.push(makeBooking({ bookingDate: new Date("2026-05-12T00:00:00.000Z"), hasLine: false, channel: "MESSENGER" }));
    rules.push(makeRule());
    const { engine } = await loadModules();
    await expect(engine.runReminders()).resolves.toMatchObject({ sent: 0, skipped: 1, failed: 0 });
    expect(pushMessageMock).not.toHaveBeenCalled();
    expect(sendMessengerUtilityReminderMock).not.toHaveBeenCalled();
    expect(messageLogs).toEqual([]);
  });

  it("不命中：今天的預約（不是明天）→ 不發送", async () => {
    vi.setSystemTime(new Date("2026-05-11T04:00:00.000Z"));
    bookings.push(
      makeBooking({
        bookingDate: new Date("2026-05-11T00:00:00.000Z"), // 今天
      }),
    );
    rules.push(makeRule());

    const { engine } = await loadModules();
    const result = await engine.runReminders();
    expect(result.total).toBe(0);
    expect(result.sent).toBe(0);
    expect(messageLogs).toHaveLength(0);
  });

  it("不命中：後天的預約 → 不發送", async () => {
    vi.setSystemTime(new Date("2026-05-11T04:00:00.000Z"));
    bookings.push(
      makeBooking({
        bookingDate: new Date("2026-05-13T00:00:00.000Z"), // 後天
      }),
    );
    rules.push(makeRule());

    const { engine } = await loadModules();
    const result = await engine.runReminders();
    expect(result.total).toBe(0);
    expect(messageLogs).toHaveLength(0);
  });

  it("不命中：CANCELLED 預約 → 不發送", async () => {
    vi.setSystemTime(new Date("2026-05-11T04:00:00.000Z"));
    bookings.push(
      makeBooking({
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
        status: "CANCELLED",
      }),
    );
    rules.push(makeRule());

    const { engine } = await loadModules();
    const result = await engine.runReminders();
    expect(result.sent).toBe(0);
    expect(messageLogs).toHaveLength(0);
  });

  it("不命中：NO_SHOW 預約 → 不發送", async () => {
    vi.setSystemTime(new Date("2026-05-11T04:00:00.000Z"));
    bookings.push(
      makeBooking({
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
        status: "NO_SHOW",
      }),
    );
    rules.push(makeRule());

    const { engine } = await loadModules();
    const result = await engine.runReminders();
    expect(result.sent).toBe(0);
    expect(messageLogs).toHaveLength(0);
  });

  it("不命中：顧客未綁 LINE → 不發送", async () => {
    vi.setSystemTime(new Date("2026-05-11T04:00:00.000Z"));
    bookings.push(
      makeBooking({
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
        hasLine: false,
      }),
    );
    rules.push(makeRule());

    const { engine } = await loadModules();
    const result = await engine.runReminders();
    expect(result.sent).toBe(0);
    expect(messageLogs).toHaveLength(1);
    expect(messageLogs[0]).toMatchObject({
      status: "SKIPPED",
      errorMessage: "LINE recipient unavailable: NO_CENTRAL_LINE",
    });
  });

  it("只有中央 LINE 時使用中央 Channel，不呼叫分店 Channel", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00.000Z"));
    bookings.push(
      makeBooking({
        customerId: "central-only",
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
        hasLine: false,
      }),
    );
    centralRecipientOverrides.set("central-only", {
      status: "READY",
      deliverable: true,
      recipientLineUserId: "U-central-only",
    });
    rules.push(makeRule());

    const { engine } = await loadModules();
    const result = await engine.runReminders();

    expect(result.sent).toBe(1);
    expect(pushMessageMock).not.toHaveBeenCalled();
    expect(pushSteamButlerMessageMock).toHaveBeenCalledWith("U-central-only", [
      expect.objectContaining({ type: "flex" }),
    ], expect.any(String), expect.any(Date));
    expect(messageLogs[0].lineRoute).toBe("CENTRAL");
  });

  it("中央與分店 LINE 同時存在時只送預約分店 Channel 一次", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00.000Z"));
    bookings.push(
      makeBooking({
        customerId: "both-routes",
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
      }),
    );
    centralRecipientOverrides.set("both-routes", {
      status: "READY",
      deliverable: true,
      recipientLineUserId: "U-central",
    });
    rules.push(makeRule());

    const { engine } = await loadModules();
    const result = await engine.runReminders();

    expect(result.sent).toBe(1);
    expect(pushMessageMock).toHaveBeenCalledTimes(1);
    expect(pushMessageMock).toHaveBeenCalledWith("store-test", "U1234567890", [
      expect.objectContaining({ type: "flex" }),
    ], expect.any(String), expect.any(Date));
    expect(pushSteamButlerMessageMock).not.toHaveBeenCalled();
    expect(messageLogs[0].lineRoute).toBe("STORE");
  });

  it("中央發送失敗時不改送分店，避免狀態不明造成重複通知", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00.000Z"));
    bookings.push(
      makeBooking({
        customerId: "central-failure",
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
        hasLine: false,
      }),
    );
    centralRecipientOverrides.set("central-failure", {
      status: "READY",
      deliverable: true,
      recipientLineUserId: "U-central-failure",
    });
    rules.push(makeRule());
    pushSteamButlerMessageMock.mockResolvedValueOnce({
      success: false,
      error: "LINE central 500",
    });

    const { engine } = await loadModules();
    const result = await engine.runReminders();

    expect(result.failed).toBe(1);
    expect(result.sent).toBe(0);
    expect(pushSteamButlerMessageMock).toHaveBeenCalledTimes(1);
    expect(pushMessageMock).not.toHaveBeenCalled();
    expect(messageLogs[0]).toMatchObject({
      status: "PENDING",
      lineRoute: "CENTRAL",
      errorMessage: "LINE delivery outcome unknown; automatic resend stopped",
    });
  });

  it("中央與分店皆存在時不先嘗試中央 Channel", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00.000Z"));
    bookings.push(
      makeBooking({
        customerId: "central-400",
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
      }),
    );
    centralRecipientOverrides.set("central-400", {
      status: "READY",
      deliverable: true,
      recipientLineUserId: "U-central-400",
    });
    rules.push(makeRule());
    const { engine } = await loadModules();
    const result = await engine.runReminders();

    expect(result.sent).toBe(1);
    expect(result.failed).toBe(0);
    expect(pushSteamButlerMessageMock).not.toHaveBeenCalled();
    expect(pushMessageMock).toHaveBeenCalledTimes(1);
    expect(messageLogs[0]).toMatchObject({
      status: "SENT",
      lineRoute: "STORE",
      errorMessage: null,
    });
  });

  it("分店 LINE 明確拒絕後改用已驗證的中央 LINE", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00.000Z"));
    bookings.push(makeBooking({
      customerId: "store-400-central-ready",
      bookingDate: new Date("2026-05-12T00:00:00.000Z"),
    }));
    centralRecipientOverrides.set("store-400-central-ready", {
      status: "READY",
      deliverable: true,
      recipientLineUserId: "U-central-ready",
    });
    rules.push(makeRule());
    pushMessageMock
      .mockResolvedValueOnce({
        success: false,
        error: 'LINE API 400: {"message":"Failed to send messages"}',
        httpStatus: 400,
        errorType: "line_api_rejected",
      })
      .mockResolvedValueOnce({
        success: false,
        error: 'LINE API 400: {"message":"Failed to send messages"}',
        httpStatus: 400,
        errorType: "line_api_rejected",
      });
    pushSteamButlerMessageMock.mockResolvedValueOnce({ success: true });

    const { engine } = await loadModules();
    const result = await engine.runReminders();

    expect(result).toMatchObject({ sent: 1, failed: 0 });
    expect(pushSteamButlerMessageMock).toHaveBeenCalledWith(
      "U-central-ready",
      [expect.objectContaining({ type: "flex" })],
      expect.any(String),
      expect.any(Date),
    );
    const keys = [
      ...pushMessageMock.mock.calls.map(call => call[3]),
      ...pushSteamButlerMessageMock.mock.calls.map(call => call[2]),
    ];
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(3);
    expect(messageLogs[0]).toMatchObject({ status: "SENT", lineRoute: "CENTRAL" });
  });

  it("中央 LINE Login 身分未通過 Messaging 驗證時不重送", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00.000Z"));
    bookings.push(makeBooking({
      customerId: "store-400-central-incompatible",
      bookingDate: new Date("2026-05-12T00:00:00.000Z"),
    }));
    centralRecipientOverrides.set("store-400-central-incompatible", {
      status: "READY",
      deliverable: true,
      recipientLineUserId: "U-login-only",
    });
    rules.push(makeRule());
    pushMessageMock
      .mockResolvedValueOnce({
        success: false,
        error: "LINE API 400",
        httpStatus: 400,
        errorType: "line_api_rejected",
      })
      .mockResolvedValueOnce({
        success: false,
        error: "LINE API 400",
        httpStatus: 400,
        errorType: "line_api_rejected",
      });
    probeSteamButlerLineRecipientMock.mockResolvedValueOnce({
      status: "INCOMPATIBLE",
      httpStatus: 404,
    });

    const { engine } = await loadModules();
    const result = await engine.runReminders();

    expect(result).toMatchObject({ sent: 0, failed: 1 });
    expect(pushSteamButlerMessageMock).not.toHaveBeenCalled();
    expect(messageLogs[0]).toMatchObject({
      status: "FAILED",
      lineRoute: "STORE",
      errorMessage: "LINE API 400; CENTRAL_LINE_NOT_MESSAGING_REACHABLE",
    });
  });

  it("idempotent：同一天重跑兩次 → 第二次 SKIPPED 不重複寫入", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00.000Z")); // 剛好 18:00 TW
    bookings.push(
      makeBooking({
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
      }),
    );
    rules.push(makeRule());

    const { engine } = await loadModules();
    const r1 = await engine.runReminders();
    expect(r1.sent).toBe(1);
    expect(messageLogs).toHaveLength(1);

    // 模擬同一天稍晚再 hit cron endpoint（手動觸發 / GitHub Actions retry）
    vi.setSystemTime(new Date("2026-05-11T14:00:00.000Z"));
    const r2 = await engine.runReminders();
    expect(r2.sent).toBe(0);
    expect(r2.skipped).toBe(1);
    expect(messageLogs).toHaveLength(1); // 沒新增
    expect(pushMessageMock).toHaveBeenCalledTimes(1); // LINE 沒被打第二次
  });

  it("主批和備援同時執行時，只有一個批次能發送", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00Z"));
    bookings.push(makeBooking({ bookingDate: new Date("2026-05-12T00:00:00Z") }));
    rules.push(makeRule());

    const { engine } = await loadModules();
    const runs = await Promise.all([engine.runReminders(), engine.runReminders()]);

    expect(runs.map(run => run.sent).sort()).toEqual([0, 1]);
    expect(pushMessageMock).toHaveBeenCalledTimes(1);
    expect(messageLogs).toHaveLength(1);
    expect(messageLogs[0].status).toBe("SENT");
  });

  it("LINE 已受理但寫回失敗時，下一批保留 PENDING 並停止重送", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00Z"));
    bookings.push(makeBooking({ bookingDate: new Date("2026-05-12T00:00:00Z") }));
    rules.push(makeRule());
    mockPrisma.messageLog.update.mockRejectedValueOnce(new Error("write failed"));

    const { engine } = await loadModules();
    await expect(engine.runReminders()).rejects.toThrow("write failed");
    expect(messageLogs[0].status).toBe("PENDING");

    const restarted = await engine.runReminders();
    expect(restarted.skipped).toBe(1);
    expect(pushMessageMock).toHaveBeenCalledTimes(1);
    expect(pushSteamButlerMessageMock).not.toHaveBeenCalled();
  });

  it.each([408, 409, 500, undefined])("受理結果不明（%s）時，停止降級與重送", async (httpStatus) => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00Z"));
    bookings.push(makeBooking({ bookingDate: new Date("2026-05-12T00:00:00Z") }));
    rules.push(makeRule());
    pushMessageMock.mockResolvedValueOnce({
      success: false, httpStatus, errorType: "line_api_rejected",
    });

    const { engine } = await loadModules();
    expect((await engine.runReminders()).failed).toBe(1);
    expect((await engine.runReminders()).skipped).toBe(1);
    expect(messageLogs[0].status).toBe("PENDING");
    expect(pushMessageMock).toHaveBeenCalledTimes(1);
    expect(pushSteamButlerMessageMock).not.toHaveBeenCalled();
  });

  it.each([
    { success: false, httpStatus: 401 },
    { success: false, deliveryAttempted: false as const, errorType: "line_api_rejected" as const },
  ])("確認未送出後可重試，沿用同一 retry key 並保留失敗紀錄 (%j)", async (rejected) => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00Z"));
    bookings.push(makeBooking({ bookingDate: new Date("2026-05-12T00:00:00Z") }));
    rules.push(makeRule());
    pushMessageMock.mockResolvedValueOnce(rejected);

    const { engine } = await loadModules();
    expect((await engine.runReminders()).failed).toBe(1);
    expect(messageLogs.map(log => log.status)).toEqual(["FAILED"]);
    expect(pushMessageMock).toHaveBeenCalledTimes(1);
    expect(pushSteamButlerMessageMock).not.toHaveBeenCalled();
    expect((await engine.runReminders()).sent).toBe(1);
    expect(pushMessageMock.mock.calls[0][3]).toBe(pushMessageMock.mock.calls[1][3]);
    expect(messageLogs.map(log => log.status)).toEqual(["FAILED", "SENT"]);
  });

  it("已有 FAILED 結果時會重試 LINE 發送", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00.000Z"));
    bookings.push(
      makeBooking({
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
      }),
    );
    rules.push(makeRule());
    messageLogs.push({
      id: "log-failed",
      ruleId: RULE_ID,
      bookingId: BOOKING_ID,
      customerId: CUSTOMER_ID,
      triggerAt: new Date("2026-05-11T10:00:00.000Z"),
      status: "FAILED",
      storeId: STORE_ID,
      createdAt: new Date("2026-05-11T10:00:00.000Z"),
      sentAt: null,
      errorMessage: "LINE API 500",
    });

    const { engine } = await loadModules();
    const result = await engine.runReminders();

    expect(result.sent).toBe(1);
    expect(result.skipped).toBe(0);
    expect(pushMessageMock).toHaveBeenCalledTimes(1);
    expect(pushSteamButlerMessageMock).not.toHaveBeenCalled();
    expect(messageLogs).toHaveLength(2);
    expect(messageLogs[1]).toMatchObject({ status: "SENT" });
  });

  it("同店同路由已有兩次 LINE 400 時停止盲目重試並要求重新綁定", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00.000Z"));
    bookings.push(
      makeBooking({ bookingDate: new Date("2026-05-12T00:00:00.000Z") }),
    );
    rules.push(makeRule());
    messageLogs.push(
      {
        id: "line-400-1",
        ruleId: RULE_ID,
        bookingId: "old-booking-1",
        customerId: CUSTOMER_ID,
        triggerAt: new Date("2026-05-01T10:00:00.000Z"),
        status: "FAILED",
        storeId: STORE_ID,
        createdAt: new Date("2026-05-01T10:00:00.000Z"),
        sentAt: null,
        channel: "LINE",
        lineRoute: "STORE",
        errorMessage: 'LINE API 400: {"message":"Failed to send messages"}',
      },
      {
        id: "line-400-2",
        ruleId: RULE_ID,
        bookingId: "old-booking-2",
        customerId: CUSTOMER_ID,
        triggerAt: new Date("2026-05-05T10:00:00.000Z"),
        status: "FAILED",
        storeId: STORE_ID,
        createdAt: new Date("2026-05-05T10:00:00.000Z"),
        sentAt: null,
        channel: "LINE",
        lineRoute: "STORE",
        errorMessage: 'LINE API 400: {"message":"Failed to send messages"}',
      },
    );

    const { engine } = await loadModules();
    const result = await engine.runReminders();

    expect(result).toMatchObject({ sent: 0, skipped: 1, failed: 0 });
    expect(pushMessageMock).not.toHaveBeenCalled();
    expect(messageLogs.at(-1)).toMatchObject({
      status: "SKIPPED",
      errorMessage: "LINE recipient unavailable: REPEATED_LINE_400_REBIND_REQUIRED",
    });
  });

  it("重新綁定後只計算新綁定時間以後的 LINE 400 並恢復發送", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00.000Z"));
    const booking = makeBooking({ bookingDate: new Date("2026-05-12T00:00:00.000Z") });
    booking.customer.lineLinkedAt = new Date("2026-05-10T00:00:00.000Z");
    bookings.push(booking);
    rules.push(makeRule());
    for (const [id, date] of [
      ["line-400-before-rebind-1", "2026-05-01T10:00:00.000Z"],
      ["line-400-before-rebind-2", "2026-05-05T10:00:00.000Z"],
    ] as const) {
      messageLogs.push({
        id,
        ruleId: RULE_ID,
        bookingId: id,
        customerId: CUSTOMER_ID,
        triggerAt: new Date(date),
        status: "FAILED",
        storeId: STORE_ID,
        createdAt: new Date(date),
        sentAt: null,
        channel: "LINE",
        lineRoute: "STORE",
        errorMessage: "LINE API 400",
      });
    }

    const { engine } = await loadModules();
    const result = await engine.runReminders();

    expect(result).toMatchObject({ sent: 1, skipped: 0, failed: 0 });
    expect(pushMessageMock).toHaveBeenCalledTimes(1);
    expect(messageLogs.at(-1)).toMatchObject({ status: "SENT" });
  });

  it("並行 race（unique constraint P2002）→ SKIPPED 不 throw", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00.000Z"));
    bookings.push(
      makeBooking({
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
      }),
    );
    rules.push(makeRule());

    const originalCreate = mockPrisma.messageLog.create;
    mockPrisma.messageLog.create = vi.fn(async () => {
      throw new MockPrismaError("Unique constraint failed", { code: "P2002" });
    });

    try {
      const { engine } = await loadModules();
      const result = await engine.runReminders();
      expect(result.sent).toBe(0);
      expect(result.skipped).toBe(1);
      expect(result.failed).toBe(0);
    } finally {
      mockPrisma.messageLog.create = originalCreate;
    }
  });

  it("LINE push 失敗 → MessageLog FAILED", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00.000Z"));
    bookings.push(
      makeBooking({
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
      }),
    );
    rules.push(makeRule());
    pushMessageMock.mockResolvedValueOnce({ success: false, error: "LINE 401", httpStatus: 401 });

    const { engine } = await loadModules();
    const result = await engine.runReminders();
    expect(result.sent).toBe(0);
    expect(result.failed).toBe(1);
    expect(messageLogs[0].status).toBe("FAILED");
    expect(messageLogs[0].errorMessage).toBe("LINE 401");
  });

  it("沒啟用規則 → 0 sent，不查 booking", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00.000Z"));
    bookings.push(
      makeBooking({ bookingDate: new Date("2026-05-12T00:00:00.000Z") }),
    );
    // rules 為空

    const { engine } = await loadModules();
    const result = await engine.runReminders();
    expect(result.total).toBe(0);
    expect(result.sent).toBe(0);
    expect(mockPrisma.booking.findMany).not.toHaveBeenCalled();
  });

  it("一筆 booking 多筆預約：每筆都觸發一則提醒", async () => {
    vi.setSystemTime(new Date("2026-05-11T10:00:00.000Z"));
    bookings.push(
      makeBooking({
        id: "b1",
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
        slotTime: "10:00",
      }),
      makeBooking({
        id: "b2",
        bookingDate: new Date("2026-05-12T00:00:00.000Z"),
        slotTime: "16:00",
      }),
    );
    rules.push(makeRule());

    const { engine } = await loadModules();
    const result = await engine.runReminders();
    expect(result.sent).toBe(2);
    expect(messageLogs).toHaveLength(2);
  });
});

// ============================================================
// getReminderStats — daily-batch dashboard 計算
// ============================================================

describe("getReminderStats (daily-batch model)", () => {
  it("18:00 前 + 有明日預約 + 無 SENT → todayPending = 預約數", async () => {
    vi.setSystemTime(new Date("2026-05-11T04:00:00.000Z")); // 12:00 TW
    bookings.push(
      makeBooking({ id: "b1", bookingDate: new Date("2026-05-12T00:00:00.000Z") }),
      makeBooking({ id: "b2", bookingDate: new Date("2026-05-12T00:00:00.000Z") }),
    );
    rules.push(makeRule());

    const { reminderQueries } = await loadModules();
    const stats = await reminderQueries.getReminderStats();
    expect(stats.enabledRules).toBe(1);
    expect(stats.todayPending).toBe(2);
    expect(stats.todaySent).toBe(0);
    expect(stats.todayFailed).toBe(0);
  });

  it("18:00 前 + 已 SENT 的預約 → 從 pending 扣除", async () => {
    vi.setSystemTime(new Date("2026-05-11T04:00:00.000Z"));
    bookings.push(
      makeBooking({ id: "b1", bookingDate: new Date("2026-05-12T00:00:00.000Z") }),
      makeBooking({ id: "b2", bookingDate: new Date("2026-05-12T00:00:00.000Z") }),
    );
    rules.push(makeRule());

    // b1 已經有 SENT log（matching today's triggerAt）
    messageLogs.push({
      id: "log-pre",
      ruleId: RULE_ID,
      bookingId: "b1",
      customerId: CUSTOMER_ID,
      triggerAt: new Date("2026-05-11T10:00:00.000Z"),
      status: "SENT",
      storeId: STORE_ID,
      createdAt: new Date("2026-05-11T04:00:00.000Z"),
      sentAt: new Date("2026-05-11T04:00:00.000Z"),
    });

    const { reminderQueries } = await loadModules();
    const stats = await reminderQueries.getReminderStats();
    expect(stats.todayPending).toBe(1); // b2 still pending
    expect(stats.todaySent).toBe(1);
  });

  it("18:00 後 → todayPending 一律 0（即使有未發送的明日預約）", async () => {
    vi.setSystemTime(new Date("2026-05-11T12:00:00.000Z")); // 20:00 TW
    bookings.push(
      makeBooking({ bookingDate: new Date("2026-05-12T00:00:00.000Z") }),
    );
    rules.push(makeRule());

    const { reminderQueries } = await loadModules();
    const stats = await reminderQueries.getReminderStats();
    expect(stats.todayPending).toBe(0);
  });

  it("規則未啟用 → todayPending = 0", async () => {
    vi.setSystemTime(new Date("2026-05-11T04:00:00.000Z"));
    bookings.push(
      makeBooking({ bookingDate: new Date("2026-05-12T00:00:00.000Z") }),
    );
    const r = makeRule();
    r.isEnabled = false;
    rules.push(r);

    const { reminderQueries } = await loadModules();
    const stats = await reminderQueries.getReminderStats();
    expect(stats.enabledRules).toBe(0);
    expect(stats.todayPending).toBe(0);
  });

  it("CANCELLED / 未綁 LINE 的明日預約 → 不算入 pending", async () => {
    vi.setSystemTime(new Date("2026-05-11T04:00:00.000Z"));
    bookings.push(
      makeBooking({ id: "b1", customerId: "c1", bookingDate: new Date("2026-05-12T00:00:00.000Z"), status: "CANCELLED" }),
      makeBooking({ id: "b2", customerId: "c2", bookingDate: new Date("2026-05-12T00:00:00.000Z"), hasLine: false }),
      makeBooking({ id: "b3", customerId: "c3", bookingDate: new Date("2026-05-12T00:00:00.000Z") }), // 唯一有效
    );
    rules.push(makeRule());

    const { reminderQueries } = await loadModules();
    const stats = await reminderQueries.getReminderStats();
    expect(stats.todayPending).toBe(1); // 只有 b3
  });
});

/** Unwrap outlined controls while keeping action assertions independent of presentation. */
function cardButtons<T>(items: T[]): T[] {
  return items.flatMap((item) => item && typeof item === "object" && "contents" in item
    ? (item as { contents: T[] }).contents
    : [item]);
}
