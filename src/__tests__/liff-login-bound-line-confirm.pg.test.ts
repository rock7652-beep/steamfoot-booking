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
vi.mock("@/server/services/store-liff-context", () => ({
  resolveStoreLiffContext: async () => ({ config: null, identityProvider: "line", channelId: "123" }),
  assertStoreLiffContext: async () => undefined,
}));
import { requestLiffLoginRecovery, confirmLiffLoginRecoveryFromBoundLine, completeApprovedLiffLoginRecovery } from "@/server/services/liff-login-recovery";

const url = resolveBookingConcurrencyTestDatabaseUrl(process.env);
const schema = `login_bound_confirm_${randomUUID().replaceAll("-", "")}`;
const scoped = url ? new URL(url) : null;
scoped?.searchParams.set("schema", schema);
const db = scoped ? new PrismaClient({ datasourceUrl: scoped.toString() }) : null;
const tables = ["Store", "User", "Account", "Customer", "CustomerIdentityLink", "AuditLog", "StoreMemberConnection", "LineRebindRequest", "LineRebindCandidate"];
const messagingUid = "U" + "a".repeat(32); // issued by the store OA's Provider
const loginUid = "U" + "b".repeat(32); // issued by the central Login Provider
const otherUid = "U" + "c".repeat(32);
const phone = "0990000401";

(url ? describe : describe.skip)("member confirms Login from the LINE already bound to them — isolated PostgreSQL", () => {
  beforeAll(async () => {
    state.db = db;
    await db!.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    const ddl = execFileSync("node_modules/.bin/prisma", ["migrate", "diff", "--from-empty", "--to-schema-datamodel", "prisma", "--script"], { encoding: "utf8" });
    for (const sql of ddl.replace(/^--.*$/gm, "").split(";").map(s => s.trim()).filter(Boolean)) {
      const table = sql.match(/^(?:CREATE TABLE|ALTER TABLE) "([^"]+)"/)?.[1] ?? sql.match(/^CREATE (?:UNIQUE )?INDEX .*? ON "([^"]+)"/)?.[1];
      const referenced = sql.match(/REFERENCES "([^"]+)"/)?.[1];
      if (sql.startsWith("CREATE TYPE") || (table && tables.includes(table) && (!referenced || tables.includes(referenced)))) await db!.$executeRawUnsafe(sql);
    }
  }, 60000);
  beforeEach(async () => {
    await db!.$executeRawUnsafe(`TRUNCATE ${tables.map(t => `"${t}"`).join(",")} CASCADE`);
    await db!.store.create({ data: { id: "store", name: "合成蒸足店", slug: "synthetic-bound-login", industryModule: "STEAMFOOT" } });
    await db!.customer.create({ data: { id: "member", storeId: "store", name: "既有會員", phone,
      lineUserId: messagingUid, lineLinkStatus: "LINKED", lineLinkedAt: new Date() } });
  });
  afterAll(async () => {
    if (db) { await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await db.$disconnect(); }
    state.db = null;
  });

  it("links the Login identity after the bound LINE sends the code, keeping notifications intact", async () => {
    const pending = await requestLiffLoginRecovery({ storeId: "store", channelId: "123", lineUserId: loginUid, phone });
    expect(pending.status).toBe("pending");
    const code = (pending as { verificationCode: string }).verificationCode;
    expect(await completeApprovedLiffLoginRecovery("store", loginUid)).toBe(false);

    expect(await confirmLiffLoginRecoveryFromBoundLine({ storeId: "store", messagingLineUserId: messagingUid, verificationCode: code.toLowerCase() })).toBe("confirmed");
    expect(await completeApprovedLiffLoginRecovery("store", loginUid)).toBe(true);

    const after = await db!.customer.findUniqueOrThrow({ where: { id: "member" }, include: { identityLinks: true } });
    expect(after).toMatchObject({ lineUserId: messagingUid, lineLinkStatus: "LINKED", userId: expect.any(String) });
    expect(after.identityLinks).toEqual([expect.objectContaining({ provider: "line", providerAccountId: loginUid, userId: after.userId })]);
    expect(await db!.account.findMany({ select: { provider: true, providerAccountId: true, userId: true } }))
      .toEqual([{ provider: "line", providerAccountId: loginUid, userId: after.userId }]);
    expect(await db!.customer.count()).toBe(1);
    expect(await db!.user.count()).toBe(1);
    expect(await db!.auditLog.count({ where: { action: "AUTHORIZE_VERIFIED_LIFF_LOGIN_RECOVERY" } })).toBe(1);
    // Replays neither create a second owner nor reopen the request.
    expect(await confirmLiffLoginRecoveryFromBoundLine({ storeId: "store", messagingLineUserId: messagingUid, verificationCode: code })).toBe("not_found");
    expect(await db!.user.count()).toBe(1);
  });

  it("a LINE that is not bound to this customer cannot confirm, and nothing changes", async () => {
    const pending = await requestLiffLoginRecovery({ storeId: "store", channelId: "123", lineUserId: loginUid, phone });
    const code = (pending as { verificationCode: string }).verificationCode;
    await db!.customer.create({ data: { id: "someone", storeId: "store", name: "他人", phone: "0990000402", lineUserId: otherUid, lineLinkStatus: "LINKED" } });
    expect(await confirmLiffLoginRecoveryFromBoundLine({ storeId: "store", messagingLineUserId: otherUid, verificationCode: code })).toBe("review");
    expect(await db!.user.count()).toBe(0);
    expect(await db!.lineRebindRequest.count()).toBe(0);
    expect(await db!.storeMemberConnection.findFirstOrThrow()).toMatchObject({ status: "PENDING" });
    expect(await completeApprovedLiffLoginRecovery("store", loginUid)).toBe(false);
  });

  it("an attacker's own Login cannot complete when the request was approved for someone else's subject", async () => {
    const pending = await requestLiffLoginRecovery({ storeId: "store", channelId: "123", lineUserId: loginUid, phone });
    const code = (pending as { verificationCode: string }).verificationCode;
    expect(await confirmLiffLoginRecoveryFromBoundLine({ storeId: "store", messagingLineUserId: messagingUid, verificationCode: code })).toBe("confirmed");
    expect(await completeApprovedLiffLoginRecovery("store", otherUid)).toBe(false);
    expect(await db!.customerIdentityLink.count()).toBe(0);
  });

  it("a blocked notification identity is not proof", async () => {
    const pending = await requestLiffLoginRecovery({ storeId: "store", channelId: "123", lineUserId: loginUid, phone });
    await db!.customer.update({ where: { id: "member" }, data: { lineLinkStatus: "BLOCKED" } });
    expect(await confirmLiffLoginRecoveryFromBoundLine({ storeId: "store", messagingLineUserId: messagingUid,
      verificationCode: (pending as { verificationCode: string }).verificationCode })).toBe("review");
    expect(await db!.user.count()).toBe(0);
  });
});
