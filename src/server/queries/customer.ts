import { steamProgressBookingSelect } from '@/lib/steam-makeup-progress';
import type { OperationTiming } from "@/lib/operation-timing";
import {unavailablePlanProgress} from "@/lib/plan-usage-progress";
import {walletPlanProgress} from "@/lib/wallet-plan-progress";
import { getHqStoreViewContext } from "@/lib/hq-store-view-context";
import { customerLabelFilterIds } from "@/server/services/customer-label-filter";
import { prisma } from "@/lib/db";
import { requireSession, requireStaffSession } from "@/lib/session";
import { AppError } from "@/lib/errors";
import { getStoreFilter } from "@/lib/manager-visibility";
import { enumerateBookableDates } from "@/lib/bookable-window";
import { resolveBookableUntilDate } from "@/lib/shop-config";
import { toLocalDateStr } from "@/lib/date-utils";
import { todayRange, monthRange, toLocalMonthStr } from "@/lib/date-utils";
import { customerListFilterWhere } from "@/lib/customer-list-filters";
import type { CustomerStage, Prisma } from "@prisma/client";
import { checkPermission, requirePermission } from "@/lib/permissions";
import { overrideLastVisitFromCompletedBookings } from "@/server/queries/customer-list-helpers";

/**
 * 桌機版顧客列表 toolbar 支援的複合篩選：
 * - status     狀態（合併 customerStage + LINE 綁定）
 *                 linked   LINE 已綁定
 *                 unlinked LINE 未綁定
 *                 lead     名單（未成為顧客）
 *                 customer 顧客（已體驗 / 已購課 / 已停用）
 * - visit      來店
 *                 month    本月曾到店
 *                 stale30  超過 30 天未到店（排除從未到店）
 *                 never    從未到店
 * - referral   推薦
 *                 has      有推薦紀錄（曾介紹過顧客）
 *                 none     無推薦紀錄
 * - sort       最近來店 / 建立時間 / 累積點數
 */
export type CustomerListStatus = "linked" | "unlinked" | "lead" | "customer";
export type CustomerListVisit = "month" | "stale30" | "never";
export type CustomerListReferral = "has" | "none";
export type CustomerListSort = "recent" | "created" | "points";

export interface ListCustomersOptions {
  labelId?: string;
  stage?: CustomerStage;
  status?: CustomerListStatus;
  visit?: CustomerListVisit;
  referral?: CustomerListReferral;
  search?: string; // name / phone / email / lineName
  assignedStaffId?: string; // 篩選所屬店長
  sort?: CustomerListSort;
  page?: number;
  pageSize?: number;
}

// ============================================================
// listCustomers
// Owner + Manager: 所有顧客（共享查看）
// Manager 也能看全部，但修改受權限控制
// ============================================================

export async function listCustomers(options: ListCustomersOptions & { activeStoreId?: string | null } = {}) {
  const user = await requireStaffSession();
  return listCustomersForUser(user, options);
}

export async function listCustomersForUser(
  user: Awaited<ReturnType<typeof requireStaffSession>>,
  options: ListCustomersOptions & { activeStoreId?: string | null } = {},
) {
  const {
    stage, status, visit, referral, search, assignedStaffId,
    sort = "recent", activeStoreId, page = 1, pageSize = 20,
  } = options;

  const labelStore = activeStoreId ?? user.storeId;
  const labelIds = labelStore ? await customerLabelFilterIds(labelStore, options.labelId) : null;
  const where: Prisma.CustomerWhereInput = {
    ...(labelIds === null ? {} : { id: { in: labelIds } }),
    ...getStoreFilter(user, activeStoreId),
    ...customerListFilterWhere({ stage, status, referral, assignedStaffId }),
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" as const } },
            { phone: { contains: search } },
            { email: { contains: search, mode: "insensitive" as const } },
            { lineName: { contains: search, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  const mergedLastOrder: Prisma.CustomerOrderByWithRelationInput = {
    mergedIntoCustomerId: { sort: "asc", nulls: "first" },
  };
  const baseOrderBy: Prisma.CustomerOrderByWithRelationInput[] =
    sort === "created"
      ? [{ createdAt: "desc" }]
      : sort === "points"
        ? [{ totalPoints: "desc" }, { createdAt: "desc" }]
        : [{ lastVisitAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }];
  const orderBy = [mergedLastOrder, ...baseOrderBy];

  const { start: todayStartLocal } = todayRange();
  const validPackageWalletWhere: Prisma.CustomerPlanWalletWhereInput = {
    status: "ACTIVE",
    remainingSessions: { gt: 0 },
    plan: { category: "PACKAGE" },
    OR: [{ expiryDate: null }, { expiryDate: { gte: todayStartLocal } }],
  };
  const include = {
    user: { select: { email: true, status: true } },
    assignedStaff: { select: { id: true, displayName: true, colorCode: true } },
    sponsor: { select: { id: true, name: true } },
    planWallets: {
      where: validPackageWalletWhere,
      select: { remainingSessions: true },
    },
    _count: { select: { sponsoredCustomers: true } },
  } satisfies Prisma.CustomerInclude;

  // 最近來店排序或來店篩選時，先以本人與同行者的完成紀錄算出一致日期，
  // 再篩選、排序和分頁，避免只修顯示造成名單結果不一致。
  const deriveVisitOrder = sort === "recent" || visit != null;
  let customers: Awaited<ReturnType<typeof prisma.customer.findMany<{ include: typeof include }>>>;
  let total: number;

  if (deriveVisitOrder) {
    const candidates = await prisma.customer.findMany({
      where,
      select: {
        id: true, storeId: true, lastVisitAt: true, createdAt: true,
        totalPoints: true, mergedIntoCustomerId: true,
      },
    });
    const ids = candidates.map((customer) => customer.id);
    const [bookingGroups, participantRows] = ids.length
      ? await Promise.all([
          prisma.booking.groupBy({
            by: ["customerId"],
            where: { customerId: { in: ids }, bookingStatus: "COMPLETED" },
            _max: { bookingDate: true },
          }),
          process.env.BOOKING_PARTICIPANTS_ENABLED === "true"
            ? prisma.bookingParticipant.findMany({
                where: {
                  status: "COMPLETED",
                  OR: candidates.map((customer) => ({
                    customerId: customer.id,
                    storeId: customer.storeId,
                  })),
                },
                select: {
                  customerId: true,
                  group: { select: { booking: { select: { bookingDate: true } } } },
                },
              })
            : Promise.resolve([]),
        ])
      : [[], []];

    const participantVisits = participantRows.flatMap((participant) =>
      participant.customerId
        ? [{ customerId: participant.customerId, bookingDate: participant.group.booking.bookingDate }]
        : [],
    );
    const withVisits = overrideLastVisitFromCompletedBookings(candidates, bookingGroups, participantVisits);
    const monthStart = monthRange(toLocalMonthStr()).start;
    const staleCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const filtered = withVisits.filter((customer) => {
      if (visit === "month") return customer.lastVisitAt !== null && customer.lastVisitAt >= monthStart;
      if (visit === "stale30") return customer.lastVisitAt !== null && customer.lastVisitAt < staleCutoff;
      if (visit === "never") return customer.lastVisitAt === null;
      return true;
    });
    filtered.sort((a, b) => {
      const mergedComparison = Number(a.mergedIntoCustomerId !== null) - Number(b.mergedIntoCustomerId !== null);
      if (mergedComparison !== 0) return mergedComparison;
      if (sort === "created") return b.createdAt.getTime() - a.createdAt.getTime();
      if (sort === "points") return b.totalPoints - a.totalPoints || b.createdAt.getTime() - a.createdAt.getTime();
      const visitComparison = (b.lastVisitAt?.getTime() ?? -Infinity) - (a.lastVisitAt?.getTime() ?? -Infinity);
      return visitComparison || b.createdAt.getTime() - a.createdAt.getTime();
    });

    total = filtered.length;
    const pageIds = filtered.slice((page - 1) * pageSize, page * pageSize).map((customer) => customer.id);
    const rows = pageIds.length
      ? await prisma.customer.findMany({
          where: { AND: [where, { id: { in: pageIds } }] },
          include,
          orderBy,
        })
      : [];
    const rowById = new Map(rows.map((customer) => [customer.id, customer]));
    customers = pageIds.flatMap((id) => {
      const row = rowById.get(id);
      return row ? [row] : [];
    }).map((customer) => ({
      ...customer,
      lastVisitAt: withVisits.find((item) => item.id === customer.id)?.lastVisitAt ?? customer.lastVisitAt,
    }));
  } else {
    const [rows, count] = await Promise.all([
      prisma.customer.findMany({
        where,
        include,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.customer.count({ where }),
    ]);
    const ids = rows.map((customer) => customer.id);
    const [bookingGroups, participantRows] = ids.length
      ? await Promise.all([
          prisma.booking.groupBy({
            by: ["customerId"],
            where: { customerId: { in: ids }, bookingStatus: "COMPLETED" },
            _max: { bookingDate: true },
          }),
          process.env.BOOKING_PARTICIPANTS_ENABLED === "true"
            ? prisma.bookingParticipant.findMany({
                where: {
                  status: "COMPLETED",
                  OR: rows.map((customer) => ({ customerId: customer.id, storeId: customer.storeId })),
                },
                select: {
                  customerId: true,
                  group: { select: { booking: { select: { bookingDate: true } } } },
                },
              })
            : Promise.resolve([]),
        ])
      : [[], []];
    const participantVisits = participantRows.flatMap((participant) =>
      participant.customerId
        ? [{ customerId: participant.customerId, bookingDate: participant.group.booking.bookingDate }]
        : [],
    );
    customers = overrideLastVisitFromCompletedBookings(rows, bookingGroups, participantVisits);
    total = count;
  }

  const customersWithStats = customers.map((customer) => ({
    ...customer,
    validPackageSessions: customer.planWallets.reduce((sum, wallet) => sum + wallet.remainingSessions, 0),
    sponsoredCount: customer._count.sponsoredCustomers,
  }));
  return { customers: customersWithStats, total, page, pageSize };
}
// Helper 抽到 ./customer-list-helpers.ts 供 vitest 直接 import 測試
// （避免測試環境拉進 next-auth / session 等 side-effect）。

// ============================================================
// searchCustomers — 用於 autocomplete（輕量版）
// ============================================================

export async function searchCustomers(query: string, limit = 10, activeStoreId?: string | null) {
  const user = await requirePermission("customer.read");

  if (!query || query.length < 1) return [];

  // autocomplete / booking 新增 / 指派方案皆走這支查詢；不能讓店長選到
  // 已合併或登入帳號已停用的 placeholder/duplicate 顧客（與 customers-table
  // 的 isInactiveRow 對齊：mergedIntoCustomerId != null 或 user.status=SUSPENDED）。
  return prisma.customer.findMany({
    where: {
      ...getStoreFilter(user, activeStoreId),
      mergedIntoCustomerId: null,
      NOT: { user: { is: { status: "SUSPENDED" } } },
      OR: [
        { name: { contains: query, mode: "insensitive" } },
        { phone: { contains: query } },
        { email: { contains: query, mode: "insensitive" } },
      ],
    },
    select: {
      id: true,
      name: true,
      phone: true,
      email: true,
      customerStage: true,
      assignedStaff: { select: { displayName: true, colorCode: true } },
      planWallets: {
        where: { status: "ACTIVE" },
        select: { remainingSessions: true },
      },
    },
    orderBy: { name: "asc" },
    take: limit,
  });
}

// ============================================================
// getCustomerDetail
// Owner: 任意顧客
// Manager: 可查看任何顧客（共享查看），但修改受權限控制
// Customer: 只有自己
// ============================================================

// 編輯表單只讀基本資料，避免等待方案逐堂、交易與預約歷史。
// 使用頁面已驗證的 session，保留詳情查詢的店別與帳號安全邊界。
export async function getCustomerEditForUser(
  user: Awaited<ReturnType<typeof requireSession>>,
  customerId: string,
) {
  if (user.role === "CUSTOMER" && user.customerId !== customerId) {
    throw new AppError("FORBIDDEN", "只能查看自己的資料");
  }
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, ...getStoreFilter(user) },
    select: {
      id: true,
      updatedAt: true,
      name: true,
      phone: true,
      email: true,
      gender: true,
      birthday: true,
      height: true,
      serviceNote: true,
      lineName: true,
      mergedIntoCustomerId: true,
      user: { select: { status: true } },
    },
  });
  if (!customer) throw new AppError("NOT_FOUND", "顧客不存在");
  if (customer.mergedIntoCustomerId) {
    throw new AppError("NOT_FOUND", "此顧客已合併進其他顧客");
  }
  if (customer.user?.status === "SUSPENDED") {
    throw new AppError("NOT_FOUND", "此顧客的登入帳號已停用");
  }
  return customer;
}

export async function getCustomerDetail(customerId: string) {
  const user = await requireSession();
  return getCustomerDetailForUser(user, customerId);
}

export async function getCustomerDetailForUser(
  user: Awaited<ReturnType<typeof requireSession>>,
  customerId: string,
  activeStoreId?: string | null,
) {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, ...getStoreFilter(user, activeStoreId) },
    include: {
      user: { select: { email: true, image: true, status: true } },
      assignedStaff: {
        select: { id: true, displayName: true, colorCode: true },
      },
      sponsor: { select: { id: true, name: true, phone: true } },
      // UI 使用的 count：sponsoredCustomers 推薦人數、bookings 累積到店次數
      // 注意：若使用不存在的 enum 值（例如尚未 merge 的 CHECKED_IN），Prisma 型別會
      // 退化成 base Customer，導致 `.planWallets` 等 relation 在 build 時消失。
      // 目前 main schema 的「完成到店」終態就是 COMPLETED。
      _count: {
        select: {
          sponsoredCustomers: true,
          bookings: { where: { bookingStatus: "COMPLETED" } },
        },
      },
      planWallets: {
        include: {
          plan: {
            select: { id: true, name: true, category: true, sessionCount: true, price: true },
          },
          // PR-2 wallet-session-ui：每張錢包的單堂明細
          sessions: {
            orderBy: { sessionNo: "asc" },
            include: {
              booking: { select: steamProgressBookingSelect },
              voidedByStaff: { select: { displayName: true } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
      },
      bookings: {
        orderBy: { bookingDate: "desc" },
        take: 20,
        include: {
          revenueStaff: { select: { displayName: true } },
          serviceStaff: { select: { displayName: true } },
        },
      },
      transactions: {
        orderBy: { createdAt: "desc" },
        take: 20,
      },
      cashbookEntries: {
        where: { type: "INCOME" },
        orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
        take: 20,
      },
      followUps: {
        orderBy: { createdAt: "desc" },
        take: 20,
        include: {
          createdBy: { select: { name: true } },
        },
      },
    },
  });
  if (!customer) throw new AppError("NOT_FOUND", "顧客不存在");

  // 已被合併進其他顧客的 source row → 視為不存在（Phase 1 行為）
  // 之後可選擇導到 target；目前最安全的處理是讓 staff 直接走列表搜尋。
  if (customer.mergedIntoCustomerId) {
    throw new AppError("NOT_FOUND", "此顧客已合併進其他顧客");
  }

  // 對應 User 已停用（孤兒 placeholder 或人工 SUSPEND）→ 同樣視為不存在，
  // 與 customers-table 的 isInactiveRow / searchCustomers 過濾對齊，
  // 防店長從直連網址或預約 / 指派方案流程繞進來操作。
  if (customer.user?.status === "SUSPENDED") {
    throw new AppError("NOT_FOUND", "此顧客的登入帳號已停用");
  }

  // Manager 現在可以查看所有顧客（共享查看）
  // 只有 CUSTOMER 角色限制只看自己
  if (user.role === "CUSTOMER") {
    if (!user.customerId || user.customerId !== customerId) {
      throw new AppError("FORBIDDEN", "只能查看自己的資料");
    }
  }

  return customer;
}

// ============================================================
// getCustomerDrawerDetail — 顧客管理右滑 Drawer 的主資料。
// 回傳基本資料、最近 50 筆預約、方案／進度及近期消費；不含獨立載入的
// 預約、待收款與健康摘要。不可依舊的 slim/ACTIVE-only 註解判斷讀取成本。
// 與詳情頁沿用相同的門市、merged、SUSPENDED 與顧客本人安全邊界。
// 分段計時僅記固定標籤與耗時，不輸出顧客識別或查詢內容。
// ============================================================

export async function getCustomerDrawerDetail(customerId: string) {
  const user = await requireSession();
  return getCustomerDrawerDetailForUser(user, customerId);
}

export async function getCustomerDrawerDetailForUser(
  user: Awaited<ReturnType<typeof requireSession>>,
  customerId: string,
  activeStoreId?: string | null,
  timing?: Pick<OperationTiming, "measure">,
) {
  const measure = <T,>(name: string, work: () => Promise<T>) => timing ? timing.measure(name, work) : work();
  const [canReadBookings, canBook, canAssignPlan, canAdjustWallet,canReadWallets,canReadConsumptionPermission] = await measure("grants", () => Promise.all([
    checkPermission(user.role,user.staffId,"booking.read"), checkPermission(user.role,user.staffId,"booking.create"),
    checkPermission(user.role,user.staffId,"wallet.create"), checkPermission(user.role,user.staffId,"wallet.adjust"),checkPermission(user.role,user.staffId,"wallet.read"),checkPermission(user.role,user.staffId,"transaction.read"),
  ]));
  const canReadConsumption=user.role!=="CUSTOMER"&&canReadConsumptionPermission;
  const customer = await measure("customerRelations", () => prisma.customer.findFirst({
    where: { id: customerId, ...getStoreFilter(user, activeStoreId) },
    include: {
      user: { select: { email: true, status: true } },
      sponsor: { select: { id: true, name: true, phone: true } },
      _count: {
        select: {
          sponsoredCustomers: true,
          bookings: { where: { bookingStatus: "COMPLETED" } },
          // 全部錢包數（含已失效）→ drawer 用 total - active 算失效張數
          planWallets: true,
        },
      },
      bookings: canReadBookings ? { orderBy: [{ bookingDate: "desc" }, { slotTime: "desc" }], take: 50, select: { id: true, bookingDate: true, slotTime: true, bookingStatus: true, bookingType: true } } : false,
      planWallets: {
        include: {
          transactions:canReadConsumption?{where:{transactionType:"PACKAGE_PURCHASE",status:"SUCCESS"},orderBy:{createdAt:"asc"},take:1,select:{createdAt:true}}:false,
          plan: { select: { id: true, name: true, sessionCount: true } },
          sessions: { select: { status: true,...(canReadBookings&&canReadWallets?{id:true,completedAt:true,voidedAt:true,booking:{select:steamProgressBookingSelect}}: {}) } },
          bookings: { select: { bookingStatus: true, isMakeup: true, people: true } },
        },
        orderBy: { createdAt: "desc" },
      },
    },
  }));
  if (!customer) throw new AppError("NOT_FOUND", "顧客不存在");

  // 與 getCustomerDetail 相同的安全閘（行為一致，防繞進來操作）
  if (customer.mergedIntoCustomerId) {
    throw new AppError("NOT_FOUND", "此顧客已合併進其他顧客");
  }
  if (customer.user?.status === "SUSPENDED") {
    throw new AppError("NOT_FOUND", "此顧客的登入帳號已停用");
  }
  if (user.role === "CUSTOMER") {
    if (!user.customerId || user.customerId !== customerId) {
      throw new AppError("FORBIDDEN", "只能查看自己的資料");
    }
  }
  const config = await measure("bookingConfig", () => prisma.shopConfig.findUnique({ where: { storeId: customer.storeId }, select: { bookableUntilDate: true } }));
  const bookingDays = enumerateBookableDates(toLocalDateStr(), resolveBookableUntilDate(config?.bookableUntilDate));
  // The drawer crosses the Server Action boundary; Prisma Decimal is not an
  // RSC-serializable value. Keep the ledger untouched and return display data.
  const drawerCustomer = { ...customer,canReadWallets,planWallets: customer.planWallets.map(wallet => ({ ...wallet,purchasedAt:wallet.transactions?.[0]?.createdAt??null,transactions:undefined,sessions:wallet.sessions?.map(session=>({status:session.status})), ...(canReadBookings&&canReadWallets?{usageProgress:wallet.sessions.some(session=>session.booking&&(session.booking.storeId!==customer.storeId||session.booking.customerId!==customer.id))?unavailablePlanProgress():walletPlanProgress({...wallet,sessions:wallet.sessions.map((session,index)=>({...session,id:session.id??String(index),completedAt:session.completedAt??null,voidedAt:session.voidedAt??null,booking:session.booking??null}))})}:{}),purchasedPrice: Number(wallet.purchasedPrice) })) };
  if (!canReadConsumption) return { ...drawerCustomer, canReadBookings, canBook, canAssignPlan, bookingDays, recentConsumption: null, canAdjustWallet };
  const [transactions, cashbookEntries] = await measure("recentConsumption", () => Promise.all([
    prisma.transaction.findMany({
      where: { storeId: customer.storeId, customerId: customer.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 5,
      select: { id: true, createdAt: true, transactionType: true, planNameSnapshot: true, amount: true, paymentMethod: true },
    }),
    prisma.cashbookEntry.findMany({
      where: { storeId: customer.storeId, customerId: customer.id, type: "INCOME" },
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      take: 5,
      select: { id: true, entryDate: true, createdAt: true, category: true, amount: true, paymentMethod: true },
    }),
  ]));
  const transactionLabels: Record<string, string> = {
    PLAN_PURCHASE: "購買方案", SINGLE_SERVICE: "單次服務", SESSION_DEDUCTION: "方案扣堂", REFUND: "退款",
  };
  const recentConsumption = [
    ...transactions.map((row) => ({
      id: `transaction:${row.id}`,
      date: row.createdAt,
      sortAt: row.createdAt,
      label: row.planNameSnapshot || transactionLabels[row.transactionType] || "消費",
      amount: Number(row.amount),
      payment: row.paymentMethod === "CASH" ? "現金" : "其他付款",
    })),
    ...cashbookEntries.map((row) => ({
      id: `cashbook:${row.id}`,
      date: row.entryDate,
      sortAt: row.createdAt,
      label: row.category?.replace(/^零售-/, "") || "現場消費",
      amount: Number(row.amount),
      payment: row.paymentMethod === "CASH" ? "現金" : "其他付款",
    })),
  ].sort((a, b) => b.sortAt.getTime() - a.sortAt.getTime()).slice(0, 5)
    .map((row) => ({ id: row.id, date: row.date, label: row.label, amount: row.amount, payment: row.payment }));

  return { ...drawerCustomer, canReadBookings, canBook, canAssignPlan, bookingDays, recentConsumption, canAdjustWallet };
}

// ============================================================
// getCustomerMergePreview — 後台合併頁的 side-by-side 預覽
// 回傳 source / target 兩筆 customer 摘要 + booking / wallet / transaction 數量。
// 與 getCustomerDetail 不同：本 query 不會 NOT_FOUND 已合併的 source（merge 工具
// 的職責就是看見已合併過的歷史，但 source 必須是 active 才能進 merge action）。
// 權限：要求 staff session + 相同 store；本身不直接操作資料，僅提供視覺確認。
// ============================================================

export type CustomerMergePreviewRow = {
  serviceMode?:boolean;
  courseMode?: boolean;
  healthCount?: number;
  id: string;
  name: string;
  phone: string;
  email: string | null;
  lineName: string | null;
  lineLinkStatus: string;
  storeId: string;
  storeName: string;
  customerStage: string;
  totalPoints: number;
  hasUserId: boolean;
  userId: string | null;
  mergedIntoCustomerId: string | null;
  bookingCount: number;
  walletCount: number;
  transactionCount: number;
  createdAt: Date;
};

export async function getCustomerMergePreview(
  sourceCustomerId: string,
  targetCustomerId: string,
): Promise<{ source: CustomerMergePreviewRow; target: CustomerMergePreviewRow }> {
  const user = await requireStaffSession();

  const ids = [sourceCustomerId, targetCustomerId];
  const customers = await prisma.customer.findMany({
    where: { id: { in: ids } },
    include: {
      store: { select: { id: true, name: true, industryModule: true } },
      _count: {
        select: {
          bookings: true,
          planWallets: true,
          transactions: true,
        },
      },
    },
  });

  const map = new Map(customers.map((c) => [c.id, c]));
  const source = map.get(sourceCustomerId);
  const target = map.get(targetCustomerId);
  if (!source) throw new AppError("NOT_FOUND", `找不到來源顧客 ${sourceCustomerId}`);
  if (!target) throw new AppError("NOT_FOUND", `找不到目標顧客 ${targetCustomerId}`);

  // store access：兩筆都必須 user 看得到
  const userStoreFilter = getStoreFilter(user);
  const allowedStoreId = (userStoreFilter as { storeId?: string }).storeId;
  // ADMIN getStoreFilter() 會回 {}（無篩選），不擋；非 ADMIN 才比對
  if (user.role !== "ADMIN" || getHqStoreViewContext(user)) {
    if (allowedStoreId && (source.storeId !== allowedStoreId || target.storeId !== allowedStoreId)) {
      throw new AppError("FORBIDDEN", "無權存取其他店舖的顧客");
    }
  }

  const toRow = (c: (typeof customers)[number]): CustomerMergePreviewRow => ({
    id: c.id,
    name: c.name,
    phone: c.phone,
    email: c.email,
    lineName: c.lineName,
    lineLinkStatus: c.lineLinkStatus,
    storeId: c.storeId,
    storeName: c.store.name,
    customerStage: c.customerStage,
    totalPoints: c.totalPoints,
    hasUserId: c.userId != null,
    userId: c.userId,
    mergedIntoCustomerId: c.mergedIntoCustomerId,
    bookingCount: c._count.bookings,
    walletCount: c._count.planWallets,
    transactionCount: c._count.transactions,
    createdAt: c.createdAt,
  });

  const sourceRow = toRow(source), targetRow = toRow(target);
  if (source.store.industryModule === "COURSE" && source.storeId === target.storeId) {
    const { coursePrisma } = await import("@/lib/course-db");
    await Promise.all([sourceRow, targetRow].map(async row => {
      const [bookings, members, purchases, health] = await Promise.all([
        coursePrisma.courseBooking.count({ where: { storeId: row.storeId, customerId: row.id } }),
        coursePrisma.courseCardMember.count({ where: { storeId: row.storeId, customerId: row.id } }),
        coursePrisma.coursePurchase.count({ where: { storeId: row.storeId, customerId: row.id } }),
        prisma.customerHealthRecord.count({ where: { storeId: row.storeId, customerId: row.id } }),
      ]);
      Object.assign(row, { courseMode: true, bookingCount: bookings, walletCount: members, transactionCount: purchases, healthCount: health });
    }));
  }
  if(source.store.industryModule==="BEAUTY"&&source.storeId===target.storeId){
    const {beautyPrisma}=await import("@/lib/beauty-db");
    await Promise.all([sourceRow,targetRow].map(async row=>{
      const [bookings,cards,purchases,health]=await Promise.all([beautyPrisma.beautyAppointment.count({where:{storeId:row.storeId,customerId:row.id}}),beautyPrisma.beautyCard.count({where:{storeId:row.storeId,OR:[{customerId:row.id},{memberIds:{has:row.id}}]}}),beautyPrisma.beautyPurchase.count({where:{storeId:row.storeId,customerId:row.id}}),prisma.customerHealthRecord.count({where:{storeId:row.storeId,customerId:row.id}})]);
      Object.assign(row,{courseMode:true,serviceMode:true,bookingCount:bookings,walletCount:cards,transactionCount:purchases,healthCount:health});
    }));
  }
  return { source: sourceRow, target: targetRow };
}
