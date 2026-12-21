import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { resolveBookingConcurrencyTestDatabaseUrl } from "./helpers/booking-concurrency-test-db";

const state = vi.hoisted(() => ({ db: null as PrismaClient | null }));
vi.mock("@/lib/db", () => ({ prisma: new Proxy({}, { get: (_target, key) => {
  if (!state.db) throw new Error("Explicit local test database required");
  const value = Reflect.get(state.db, key);
  return typeof value === "function" ? value.bind(state.db) : value;
} }) }));
// Only the store's channel configuration boundary is stubbed: a legacy store
// whose Messaging OA lives under a different Provider than the central Login.
vi.mock("@/lib/industry-module-server", () => ({ getStoreIndustryModule: async () => "steamfoot" }));
vi.mock("@/server/services/inventory", () => ({ inventoryTransactionAccess: async () => () => true }));
vi.mock("@/server/services/store-liff-context", () => ({
  resolveStoreLiffContext: async () => ({ config: null, identityProvider: "line", channelId: "123" }),
  assertStoreLiffContext: async () => undefined,
}));
import { requestLiffLoginRecovery, approveLiffLoginRecovery, completeApprovedLiffLoginRecovery, settleVerifiedLiffLoginRequest } from "@/server/services/liff-login-recovery";
import type { InventoryContext } from "@/server/services/inventory";
import { loginReviewRequesterKey, loginRequestKey } from "@/server/services/liff-login-review-reminder";
import { centralLineAccountWhere } from "@/server/services/store-provider-login-link";
import { resolveVerifiedLineCustomer } from "@/server/services/verified-line-customer";
import { installDigitalManagerNoticeTable } from "./helpers/digital-manager-notice-test-table";

const url = resolveBookingConcurrencyTestDatabaseUrl(process.env);
const schema = `login_staff_complete_${randomUUID().replaceAll("-", "")}`;
const scoped = url ? new URL(url) : null;
scoped?.searchParams.set("schema", schema);
const db = scoped ? new PrismaClient({ datasourceUrl: scoped.toString() }) : null;
const tables = ["Store", "User", "Account", "Customer", "CustomerIdentityLink", "AuditLog", "StoreMemberConnection", "LineRebindRequest", "LineRebindCandidate", "StoreCustomerRequest", "CentralMemberLinkReviewRequest"];
const messagingUid = "U" + "a".repeat(32); // issued by the store OA's Provider
const loginUid = "U" + "b".repeat(32); // issued by the central Login Provider
const otherUid = "U" + "c".repeat(32);
const staff = { storeId: "store", user: { id: "staff-user", role: "OWNER" } } as unknown as InventoryContext;
const phone = "0990000401";

(url ? describe : describe.skip)("staff-approved Login recovery completes without the form — isolated PostgreSQL", () => {
  beforeAll(async () => {
    state.db = db;
    await db!.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    const ddl = execFileSync("node_modules/.bin/prisma", ["migrate", "diff", "--from-empty", "--to-schema-datamodel", "prisma", "--script"], { encoding: "utf8" });
    for (const sql of ddl.replace(/^--.*$/gm, "").split(";").map(s => s.trim()).filter(Boolean)) {
      const table = sql.match(/^(?:CREATE TABLE|ALTER TABLE) "([^"]+)"/)?.[1] ?? sql.match(/^CREATE (?:UNIQUE )?INDEX .*? ON "([^"]+)"/)?.[1];
      const referenced = sql.match(/REFERENCES "([^"]+)"/)?.[1];
      if (sql.startsWith("CREATE TYPE") || (table && tables.includes(table) && (!referenced || tables.includes(referenced)))) await db!.$executeRawUnsafe(sql);
    }
    await installDigitalManagerNoticeTable(db!);
  }, 60000);
  beforeEach(async () => {
    await db!.$executeRawUnsafe(`TRUNCATE ${tables.map(t => `"${t}"`).join(",")} CASCADE`);
    await db!.store.create({ data: { id: "store", name: "合成蒸足店", slug: "synthetic-staff-login", industryModule: "STEAMFOOT" } });
    await db!.user.create({ data: { id: "staff-user", name: "店長", role: "OWNER", email: "owner@example.invalid" } });
    // The store OA's recipient for this member (a different Provider than the central Login).
    await db!.customer.create({ data: { id: "member", storeId: "store", name: "既有會員", phone,
      lineUserId: messagingUid, lineLinkStatus: "LINKED", lineLinkedAt: new Date() } });
  });
  afterAll(async () => {
    if (db) { await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await db.$disconnect(); }
    state.db = null;
  });

  it("after staff confirm the person, the next open links the Login identity once; notifications untouched", async () => {
    const pending = await requestLiffLoginRecovery({ storeId: "store", channelId: "123", lineUserId: loginUid, phone });
    const code = (pending as { verificationCode: string }).verificationCode;
    expect(await completeApprovedLiffLoginRecovery("store", loginUid, "123")).toBe(false); // nothing before staff confirm
    const request = await db!.storeMemberConnection.findFirstOrThrow();
    await approveLiffLoginRecovery(staff, request.id, "member", code);
    expect(await completeApprovedLiffLoginRecovery("store", otherUid, "123")).toBe(false); // another Login cannot use it
    expect(await completeApprovedLiffLoginRecovery("store", loginUid, "999")).toBe(false); // another Login channel cannot use it
    expect(await completeApprovedLiffLoginRecovery("store", loginUid, "123")).toBe(true);
    const after = await db!.customer.findUniqueOrThrow({ where: { id: "member" }, include: { identityLinks: true } });
    expect(after).toMatchObject({ lineUserId: messagingUid, lineLinkStatus: "LINKED", userId: expect.any(String) });
    expect(after.identityLinks).toEqual([expect.objectContaining({ provider: "line", providerAccountId: loginUid, userId: after.userId })]);
    expect(await db!.account.findMany({ select: { provider: true, providerAccountId: true } })).toEqual([{ provider: "line", providerAccountId: loginUid }]);
    expect(await db!.customer.count()).toBe(1);
    expect(await db!.user.count({ where: { role: "CUSTOMER" } })).toBe(1);
    // The grant is used up: a repeat neither duplicates nor reopens anything.
    expect(await completeApprovedLiffLoginRecovery("store", loginUid, "123")).toBe(false);
    expect(await db!.customerIdentityLink.count()).toBe(1);
  });

  it("the store's notification binding alone never links a Login identity", async () => {
    await requestLiffLoginRecovery({ storeId: "store", channelId: "123", lineUserId: loginUid, phone });
    expect(await completeApprovedLiffLoginRecovery("store", loginUid, "123")).toBe(false);
    expect(await completeApprovedLiffLoginRecovery("store", messagingUid, "123")).toBe(false);
    expect(await db!.customerIdentityLink.count()).toBe(0);
    expect(await db!.user.count({ where: { role: "CUSTOMER" } })).toBe(0);
  });

  // Regression 2026-12-05 (Zhubei store-Provider login): an existing member whose store record
  // holds the central Login id as recipient asks on the store-Provider channel; staff confirm.
  it("staff confirmation closes the login-review reminder; the store-Provider Login id is marked, the central one stays central", async () => {
    await db!.customer.update({ where: { id: "member" }, data: { lineUserId: loginUid } });
    const user = await db!.user.create({ data: { name: "既有會員", phone, role: "CUSTOMER", status: "ACTIVE" } });
    await db!.account.create({ data: { userId: user.id, provider: "line", providerAccountId: loginUid, type: "oauth" } });
    await db!.customer.update({ where: { id: "member" }, data: { userId: user.id } });
    await db!.customerIdentityLink.create({ data: { userId: user.id, storeId: "store", customerId: "member", provider: "line", providerAccountId: loginUid, lineUserId: loginUid } });
    const reminder = await db!.storeCustomerRequest.create({ data: { storeId: "store", requesterKey: loginReviewRequesterKey("store", "member"),
      customerId: "member", category: "OTHER", summary: "會員專區登入待核對", needKey: "k".repeat(64) } });

    const pending = await requestLiffLoginRecovery({ storeId: "store", channelId: "123", lineUserId: messagingUid, phone });
    const request = await db!.storeMemberConnection.findFirstOrThrow();
    await approveLiffLoginRecovery(staff, request.id, "member", (pending as { verificationCode: string }).verificationCode);
    expect(await db!.storeCustomerRequest.findUniqueOrThrow({ where: { id: reminder.id } }))
      .toMatchObject({ status: "DONE", statusByName: "店長", statusById: "staff-user" });

    expect(await completeApprovedLiffLoginRecovery("store", messagingUid, "123", "store-provider:2005377483")).toBe(true);
    expect(await db!.account.findUniqueOrThrow({ where: { provider_providerAccountId: { provider: "line", providerAccountId: messagingUid } } }))
      .toMatchObject({ userId: user.id, scope: "store-provider:2005377483" });
    expect((await db!.account.findMany({ where: centralLineAccountWhere(user.id) })).map(row => row.providerAccountId)).toEqual([loginUid]);
    expect(await resolveVerifiedLineCustomer("store", messagingUid)).toMatchObject({ id: "member", userId: user.id });
    expect(await resolveVerifiedLineCustomer("store", loginUid)).toMatchObject({ id: "member", userId: user.id });
    expect((await db!.customer.findUniqueOrThrow({ where: { id: "member" } })).lineUserId).toBe(loginUid); // recipient untouched
    expect(await db!.customer.count()).toBe(1);
  });
  async function establishVerifiedLogin() {
    const user = await db!.user.create({ data: { name: "既有會員", phone, role: "CUSTOMER", status: "ACTIVE" } });
    await db!.account.create({ data: { userId: user.id, provider: "line", providerAccountId: loginUid, type: "oauth" } });
    await db!.customer.update({ where: { id: "member" }, data: { userId: user.id } });
    await db!.customerIdentityLink.create({ data: { userId: user.id, storeId: "store", customerId: "member", provider: "line", providerAccountId: loginUid, lineUserId: loginUid } });
    return user;
  }

  it("an already verified member retires an expired exact request, not a competing LINE account's request", async () => {
    await requestLiffLoginRecovery({ storeId: "store", channelId: "123", lineUserId: loginUid, phone });
    const exact = await db!.storeMemberConnection.findFirstOrThrow();
    await requestLiffLoginRecovery({ storeId: "store", channelId: "123", lineUserId: otherUid, phone });
    const other = await db!.storeMemberConnection.findFirstOrThrow({ where: { lineUserId: loginRequestKey("store", otherUid) } });
    const reminder = await db!.storeCustomerRequest.create({ data: { storeId: "store", requesterKey: loginReviewRequesterKey("store", "member"),
      customerId: "member", category: "OTHER", summary: "會員專區登入待核對", needKey: "k".repeat(64) } });
    await db!.storeMemberConnection.update({ where: { id: exact.id }, data: { expiresAt: new Date(0) } });
    const user = await establishVerifiedLogin();
    const subject = { storeId: "store", channelId: "123", lineUserId: loginUid, customerId: "member", userId: user.id };
    await settleVerifiedLiffLoginRequest({ ...subject, channelId: "999" });
    await settleVerifiedLiffLoginRequest({ ...subject, lineUserId: otherUid });
    expect((await db!.storeMemberConnection.findUniqueOrThrow({ where: { id: exact.id } })).status).toBe("PENDING");
    expect((await db!.storeMemberConnection.findUniqueOrThrow({ where: { id: other.id } })).status).toBe("PENDING");
    await settleVerifiedLiffLoginRequest(subject);
    expect(await db!.storeMemberConnection.findUniqueOrThrow({ where: { id: exact.id } })).toMatchObject({ status: "RESOLVED", confirmedAt: null, confirmedByUserId: null });
    expect((await db!.storeMemberConnection.findUniqueOrThrow({ where: { id: other.id } })).status).toBe("PENDING");
    expect((await db!.storeCustomerRequest.findUniqueOrThrow({ where: { id: reminder.id } })).status).toBe("PENDING");
    expect(await db!.lineRebindRequest.count()).toBe(0);
    expect(await db!.account.count()).toBe(1);
  });

  it("a verified login closes its own obsolete reminder without changing notification or granting credentials", async () => {
    await requestLiffLoginRecovery({ storeId: "store", channelId: "123", lineUserId: loginUid, phone });
    const exact = await db!.storeMemberConnection.findFirstOrThrow();
    const reminder = await db!.storeCustomerRequest.create({ data: { storeId: "store", requesterKey: loginReviewRequesterKey("store", "member"),
      customerId: "member", category: "OTHER", summary: "會員專區登入待核對", needKey: "k".repeat(64) } });
    const user = await establishVerifiedLogin();
    const subject = { storeId: "store", channelId: "123", lineUserId: loginUid, customerId: "member", userId: user.id };
    await settleVerifiedLiffLoginRequest(subject);
    await settleVerifiedLiffLoginRequest(subject);
    expect(await db!.storeMemberConnection.findUniqueOrThrow({ where: { id: exact.id } })).toMatchObject({ status: "RESOLVED", confirmedAt: null, confirmedByUserId: null });
    expect(await db!.storeCustomerRequest.findUniqueOrThrow({ where: { id: reminder.id } })).toMatchObject({ status: "DONE", statusById: null });
    expect(await db!.customer.findUniqueOrThrow({ where: { id: "member" } })).toMatchObject({ lineUserId: messagingUid, userId: user.id });
    expect(await db!.lineRebindRequest.count()).toBe(0);
    expect(await db!.account.count()).toBe(1);
  });

});
