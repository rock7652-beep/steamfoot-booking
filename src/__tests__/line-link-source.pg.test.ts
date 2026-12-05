import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { resolveBookingConcurrencyTestDatabaseUrl } from "./helpers/booking-concurrency-test-db";

const state = vi.hoisted(() => ({ db: null as PrismaClient | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: new Proxy({}, { get: (_target, key) => {
  if (!state.db) throw new Error("Explicit local test database required");
  const value = Reflect.get(state.db, key);
  return typeof value === "function" ? value.bind(state.db) : value;
} }) }));
process.env.DIGITAL_BUTLER_ENCRYPTION_KEY ??= randomBytes(32).toString("base64url");
process.env.NEXTAUTH_URL ??= "https://synthetic.example.invalid";

import { isTrustedLineRecipient } from "@/server/services/line-link-trust";
import { resolveVerifiedLineCustomer } from "@/server/services/verified-line-customer";
import { resolvePublicTrialLineCustomer } from "@/server/services/public-trial-line-customer";
import { centralLineAccountWhere, linkStoreProviderLogin, shouldOfferProviderBridge } from "@/server/services/store-provider-login-link";
import { createTrialBookingChatLink, claimChatEntryNotificationIdentity, resolveTrialBookingChatLink } from "@/server/services/trial-booking-chat-link";
import { resolvePublicTrialLoginCustomer } from "@/server/services/public-trial-login-customer";
import { resolveCentralMemberLineLoginChannelId } from "@/lib/liff/central-member-config";
import { activateVerifiedNotificationMember } from "@/server/services/verified-notification-first-login";
import { activateUnlinkedStoreMember } from "@/server/services/precreated-first-line-login";
import { loginRequestKey, loginReviewRequesterKey } from "@/server/services/liff-login-review-reminder";
import { installDigitalManagerNoticeTable } from "./helpers/digital-manager-notice-test-table";

const url = resolveBookingConcurrencyTestDatabaseUrl(process.env);
const schema = `line_link_source_${randomUUID().replaceAll("-", "")}`;
const scoped = url ? new URL(url) : null;
scoped?.searchParams.set("schema", schema);
const db = scoped ? new PrismaClient({ datasourceUrl: scoped.toString() }) : null;
const tables = ["Store", "User", "Account", "Customer", "CustomerIdentityLink", "AuditLog", "TrialBookingLink",
  "CentralMemberLinkReviewRequest", "LineRebindRequest", "StoreCustomerRequest", "StoreMemberConnection"];
const messagingUid = "U" + "a".repeat(32); // store OA (Messaging) id
const loginUid = "U" + "b".repeat(32); // central LINE Login id (different Provider)
const strangerUid = "U" + "c".repeat(32);
const phone = "0990000501";

/** Runs the migration's own trigger SQL, so the tested guard is the shipped one. */
function migrationTriggerStatements(): string[] {
  const sql = readFileSync("prisma/migrations/20261204090000_customer_line_link_source/migration.sql", "utf8");
  const fn = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION"), sql.indexOf("LANGUAGE plpgsql;") + "LANGUAGE plpgsql;".length);
  const trigger = sql.slice(sql.indexOf("CREATE TRIGGER"), sql.indexOf("COMMIT;")).trim().replace(/;$/, "");
  return [fn, trigger];
}

(url ? describe : describe.skip)("LINE binding source and trusted identity — isolated PostgreSQL", () => {
  beforeAll(async () => {
    state.db = db;
    await db!.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    await db!.$executeRawUnsafe(`SET search_path TO "${schema}"`);
    const ddl = execFileSync("node_modules/.bin/prisma", ["migrate", "diff", "--from-empty", "--to-schema-datamodel", "prisma", "--script"], { encoding: "utf8" });
    for (const sql of ddl.replace(/^--.*$/gm, "").split(";").map(s => s.trim()).filter(Boolean)) {
      const table = sql.match(/^(?:CREATE TABLE|ALTER TABLE) "([^"]+)"/)?.[1] ?? sql.match(/^CREATE (?:UNIQUE )?INDEX .*? ON "([^"]+)"/)?.[1];
      const referenced = sql.match(/REFERENCES "([^"]+)"/)?.[1];
      if (sql.startsWith("CREATE TYPE") || (table && tables.includes(table) && (!referenced || tables.includes(referenced)))) await db!.$executeRawUnsafe(sql);
    }
    for (const statement of migrationTriggerStatements()) await db!.$executeRawUnsafe(`SET search_path TO "${schema}"; ${statement}`.replace(/^SET search_path TO "[^"]+"; /, ""));
    await installDigitalManagerNoticeTable(db!);
  }, 60000);
  beforeEach(async () => {
    await db!.$executeRawUnsafe(`TRUNCATE ${tables.map(t => `"${t}"`).join(",")} CASCADE`);
    await db!.store.create({ data: { id: "store", name: "合成竹北店", slug: "zhubei", industryModule: "STEAMFOOT" } });
  });
  afterAll(async () => {
    if (db) { await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await db.$disconnect(); }
    state.db = null;
  });

  const member = async (data: Record<string, unknown> = {}) => {
    const user = await db!.user.create({ data: { name: "既有會員", phone, role: "CUSTOMER", status: "ACTIVE" } });
    await db!.account.create({ data: { userId: user.id, provider: "line", providerAccountId: loginUid, type: "oauth" } });
    const customer = await db!.customer.create({ data: { storeId: "store", name: "既有會員", phone, userId: user.id, ...data } });
    await db!.customerIdentityLink.create({ data: { userId: user.id, storeId: "store", customerId: customer.id, provider: "line", providerAccountId: loginUid, lineUserId: loginUid } });
    return { user, customer };
  };

  it("the migration trigger never lets a new LINE inherit an older trusted source", async () => {
    const c = await db!.customer.create({ data: { storeId: "store", name: "顧客", phone, lineUserId: messagingUid, lineLinkStatus: "LINKED", lineLinkSource: "CODE" } });
    await db!.customer.update({ where: { id: c.id }, data: { lineLinkedAt: new Date() } });
    expect((await db!.customer.findUniqueOrThrow({ where: { id: c.id } })).lineLinkSource).toBe("CODE"); // unrelated update keeps it
    await db!.customer.update({ where: { id: c.id }, data: { lineUserId: strangerUid } }); // a writer that states no source
    expect((await db!.customer.findUniqueOrThrow({ where: { id: c.id } })).lineLinkSource).toBeNull();
    await db!.customer.update({ where: { id: c.id }, data: { lineUserId: messagingUid, lineLinkSource: "PHONE" } });
    expect((await db!.customer.findUniqueOrThrow({ where: { id: c.id } })).lineLinkSource).toBe("PHONE");
    // A second phone-only binding from another LINE stays PHONE (never becomes unknown).
    await db!.customer.update({ where: { id: c.id }, data: { lineUserId: strangerUid, lineLinkSource: "PHONE" } });
    expect((await db!.customer.findUniqueOrThrow({ where: { id: c.id } })).lineLinkSource).toBe("PHONE");
    await db!.customer.update({ where: { id: c.id }, data: { lineUserId: null, lineLinkStatus: "UNLINKED" } }); // existing unbind
    expect((await db!.customer.findUniqueOrThrow({ where: { id: c.id } })).lineLinkSource).toBeNull();
  });

  it("phone-only and unrecorded bindings are not trusted; a same-Provider Login id or trusted source is", async () => {
    const { customer } = await member({ lineUserId: messagingUid, lineLinkStatus: "LINKED", lineLinkSource: "PHONE" });
    expect(await isTrustedLineRecipient(db!, customer)).toBe(false);
    await db!.customer.update({ where: { id: customer.id }, data: { lineLinkSource: null } });
    expect(await isTrustedLineRecipient(db!, { ...customer, lineLinkSource: null })).toBe(false);
    // Same Provider: the recipient is exactly the member's verified Login id.
    expect(await isTrustedLineRecipient(db!, { userId: customer.userId, lineUserId: loginUid, lineLinkSource: null })).toBe(true);
    expect(await isTrustedLineRecipient(db!, { userId: customer.userId, lineUserId: messagingUid, lineLinkSource: "STAFF" })).toBe(true);
    expect(await isTrustedLineRecipient(db!, { userId: customer.userId, lineUserId: messagingUid, lineLinkSource: "CHAT" })).toBe(false);
  });

  it("legacy LINE login never resolves a member from a phone-only or unknown-source recipient", async () => {
    const user = await db!.user.create({ data: { name: "密碼會員", phone, role: "CUSTOMER", status: "ACTIVE" } });
    const victim = await db!.customer.create({ data: { storeId: "store", name: "密碼會員", phone, userId: user.id,
      lineUserId: strangerUid, lineLinkStatus: "LINKED", lineLinkSource: "PHONE" } });
    expect(await resolveVerifiedLineCustomer("store", strangerUid)).toBeNull();
    await db!.customer.update({ where: { id: victim.id }, data: { lineLinkSource: null } });
    expect(await resolveVerifiedLineCustomer("store", strangerUid)).toBeNull();
    await db!.customer.update({ where: { id: victim.id }, data: { lineLinkSource: "CODE" } });
    expect(await resolveVerifiedLineCustomer("store", strangerUid)).toMatchObject({ id: victim.id });
  });

  it("a forwarded chat entry never joins someone else's chat to an existing member", async () => {
    const { customer } = await member();
    const login = await createTrialBookingChatLink({ storeId: "store", channel: "LINE", chatIdentity: loginUid,
      verifiedLogin: { channelId: resolveCentralMemberLineLoginChannelId(), lineUserId: loginUid }, notificationVerified: false, notificationLineUserId: strangerUid });
    const entry = await resolveTrialBookingChatLink(new URL(login.url).searchParams.get("entry")!);
    expect(await resolvePublicTrialLoginCustomer({ entry: entry!, name: "既有會員", phone })).toMatchObject({ status: "resolved" });
    expect((await db!.customer.findUniqueOrThrow({ where: { id: customer.id } })).lineUserId).toBeNull();
  });

  it("LINE trial booking: the chat entry and LINE Login are joined at booking, without a separate notification step", async () => {
    const chat = await createTrialBookingChatLink({ storeId: "store", channel: "LINE", chatIdentity: messagingUid });
    const chatEntry = new URL(chat.url).searchParams.get("entry")!;
    const notificationLineUserId = await claimChatEntryNotificationIdentity(chatEntry, "store");
    expect(notificationLineUserId).toBe(messagingUid);
    expect(await claimChatEntryNotificationIdentity(chatEntry, "store")).toBeNull(); // consumed once
    const login = await createTrialBookingChatLink({ storeId: "store", channel: "LINE", chatIdentity: loginUid,
      verifiedLogin: { channelId: resolveCentralMemberLineLoginChannelId(), lineUserId: loginUid }, notificationVerified: false, notificationLineUserId: notificationLineUserId! });
    const entry = await resolveTrialBookingChatLink(new URL(login.url).searchParams.get("entry")!);
    expect(entry?.notificationLineUserId).toBe(messagingUid);
    const result = await resolvePublicTrialLoginCustomer({ entry: entry!, name: "新體驗客", phone: "0990000503" });
    expect(result.status).toBe("resolved");
    const created = await db!.customer.findFirstOrThrow({ where: { phone: "0990000503" }, include: { identityLinks: true } });
    expect(created).toMatchObject({ lineUserId: messagingUid, lineLinkStatus: "LINKED", lineLinkSource: "CHAT", userId: expect.any(String) });
    // The chat id may belong to whoever forwarded the link: notifications only, no AI personal data.
    expect(await isTrustedLineRecipient(db!, created)).toBe(false);
    expect(created.identityLinks).toEqual([expect.objectContaining({ provider: "line", providerAccountId: loginUid })]);
  });

  it("a trial chat entry plus someone's phone number gives only an untrusted recipient", async () => {
    const victim = await db!.customer.create({ data: { storeId: "store", name: "既有顧客", phone: "0990000507" } });
    expect(await resolvePublicTrialLineCustomer({ storeId: "store", phone: "0990000507", messagingLineUserId: strangerUid })).toMatchObject({ status: "rebound" });
    const after = await db!.customer.findUniqueOrThrow({ where: { id: victim.id } });
    expect(after).toMatchObject({ lineUserId: strangerUid, lineLinkSource: "PHONE" });
    expect(await isTrustedLineRecipient(db!, after)).toBe(false);
    expect(await resolveVerifiedLineCustomer("store", strangerUid)).toBeNull();
    expect(await activateVerifiedNotificationMember({ storeId: "store", lineUserId: strangerUid })).toBe("review");
  });

  it("an existing record is never adopted through a chat link, even when its recipient is trusted", async () => {
    await db!.customer.create({ data: { storeId: "store", name: "門市顧客", phone: "0990000508", lineUserId: messagingUid, lineLinkStatus: "LINKED", lineLinkSource: "STAFF" } });
    const login = await createTrialBookingChatLink({ storeId: "store", channel: "LINE", chatIdentity: strangerUid,
      verifiedLogin: { channelId: resolveCentralMemberLineLoginChannelId(), lineUserId: strangerUid }, notificationVerified: false, notificationLineUserId: messagingUid });
    const entry = await resolveTrialBookingChatLink(new URL(login.url).searchParams.get("entry")!);
    expect((await resolvePublicTrialLoginCustomer({ entry: entry!, name: "門市顧客", phone: "0990000508" })).status).toBe("conflict");
    expect(await db!.user.count({ where: { role: "CUSTOMER" } })).toBe(0);
  });

  it("a record bound only by phone is never adopted by a trial login, even from the same chat", async () => {
    await db!.customer.create({ data: { storeId: "store", name: "門市顧客", phone: "0990000504", lineUserId: messagingUid, lineLinkStatus: "LINKED", lineLinkSource: "PHONE" } });
    const login = await createTrialBookingChatLink({ storeId: "store", channel: "LINE", chatIdentity: loginUid,
      verifiedLogin: { channelId: resolveCentralMemberLineLoginChannelId(), lineUserId: loginUid }, notificationVerified: false, notificationLineUserId: messagingUid });
    const entry = await resolveTrialBookingChatLink(new URL(login.url).searchParams.get("entry")!);
    expect((await resolvePublicTrialLoginCustomer({ entry: entry!, name: "門市顧客", phone: "0990000504" })).status).toBe("conflict");
    expect(await db!.user.count({ where: { role: "CUSTOMER" } })).toBe(0);
  });

  it("first login never activates from a phone-only binding or from name and phone alone", async () => {
    // Same Provider: the phone-bound recipient equals the Login id, but the binding proves nothing.
    await db!.customer.create({ data: { storeId: "store", name: "門市顧客", phone: "0990000505", lineUserId: loginUid, lineLinkStatus: "LINKED", lineLinkSource: "PHONE" } });
    expect(await activateVerifiedNotificationMember({ storeId: "store", lineUserId: loginUid })).toBe("review");
    expect(await activateUnlinkedStoreMember({ storeId: "store", lineUserId: loginUid, name: "門市顧客", phone: "0990000505" })).toBe("review");
    await db!.customer.create({ data: { storeId: "store", name: "現場客", phone: "0990000506" } });
    expect(await activateUnlinkedStoreMember({ storeId: "store", lineUserId: strangerUid, name: "現場客", phone: "0990000506" })).toBe("review");
    expect(await db!.user.count({ where: { role: "CUSTOMER" } })).toBe(0);
    // A store-code binding of the same Login id still activates once.
    await db!.customer.updateMany({ where: { phone: "0990000505" }, data: { lineLinkSource: "CODE" } });
    expect(await activateVerifiedNotificationMember({ storeId: "store", lineUserId: loginUid })).toBe("activated");
  });

  const join = (lineUserId: string, proofUserId: string) =>
    linkStoreProviderLogin({ storeId: "store", lineUserId, channelId: "2011147985", providerId: "2005377483", proofUserId });

  it("store-Provider login: a fresh central-login proof joins the new LINE id once, without touching notifications", async () => {
    // Member signed up through the central channel (loginUid); the store chat recipient is the store-Provider id.
    const { user, customer } = await member({ lineUserId: messagingUid, lineLinkStatus: "LINKED", lineLinkSource: "PHONE" });
    expect(await isTrustedLineRecipient(db!, customer)).toBe(false);
    expect(await join(messagingUid, user.id)).toBe("linked");
    expect(await resolveVerifiedLineCustomer("store", messagingUid)).toMatchObject({ id: customer.id, userId: user.id });
    const after = await db!.customer.findUniqueOrThrow({ where: { id: customer.id } });
    // The recipient and its recorded source are untouched; the member's own login now matches it.
    expect(after).toMatchObject({ lineUserId: messagingUid, lineLinkSource: "PHONE", userId: user.id });
    expect(await isTrustedLineRecipient(db!, after)).toBe(true);
    expect(await db!.customer.count()).toBe(1); // no duplicate member
    expect(await db!.account.findUniqueOrThrow({ where: { provider_providerAccountId: { provider: "line", providerAccountId: messagingUid } } }))
      .toMatchObject({ userId: user.id, scope: "store-provider:2005377483" });
    // Code that needs the central LINE id (registration merge) still gets the central one.
    expect((await db!.account.findMany({ where: centralLineAccountWhere(user.id) })).map(row => row.providerAccountId)).toEqual([loginUid]);
    // Idempotent.
    expect(await join(messagingUid, user.id)).toBe("linked");
    expect(await db!.account.count({ where: { userId: user.id } })).toBe(2);
  });

  it("store-Provider login never joins a staff account or without a proven member", async () => {
    const { user } = await member({ lineUserId: messagingUid, lineLinkStatus: "LINKED", lineLinkSource: "PHONE" });
    expect(await join(messagingUid, "")).toBe("not_applicable");
    await db!.user.update({ where: { id: user.id }, data: { role: "STAFF" } });
    expect(await join(messagingUid, user.id)).toBe("not_applicable");
    await db!.user.update({ where: { id: user.id }, data: { role: "CUSTOMER", status: "SUSPENDED" } });
    expect(await join(messagingUid, user.id)).toBe("not_applicable");
    expect(await db!.account.count({ where: { userId: user.id } })).toBe(1);
  });

  it("store-Provider login never joins for a non-member or a LINE id belonging to someone else", async () => {
    const { user } = await member({ lineUserId: messagingUid, lineLinkStatus: "LINKED", lineLinkSource: "PHONE" });
    const outsider = await db!.user.create({ data: { name: "非會員", role: "CUSTOMER", status: "ACTIVE" } });
    expect(await join(strangerUid, outsider.id)).toBe("not_applicable");
    // The LINE id is another customer's notification recipient: not this member's to take.
    await db!.customer.create({ data: { storeId: "store", name: "他人", phone: "0990000509", lineUserId: strangerUid, lineLinkStatus: "LINKED" } });
    expect(await join(strangerUid, user.id)).toBe("not_applicable");
    // The LINE id is already another user's login.
    const other = await db!.user.create({ data: { name: "他人帳號", role: "CUSTOMER", status: "ACTIVE" } });
    const otherUid = "U" + "d".repeat(32);
    await db!.account.create({ data: { userId: other.id, provider: "line", providerAccountId: otherUid, type: "oauth" } });
    expect(await join(otherUid, user.id)).toBe("not_applicable");
    expect(await db!.account.count({ where: { userId: user.id } })).toBe(1);
  });

  // Security review 2026-12-05 (M1): one LINE account has one id per Provider, so a second id is never joined silently.
  it("a member already joined in this Provider never gets a second LINE id automatically (goes to the store instead)", async () => {
    const { user } = await member({});
    expect(await join(messagingUid, user.id)).toBe("linked");
    expect(await join(strangerUid, user.id)).toBe("not_applicable");
    expect(await db!.account.count({ where: { userId: user.id, scope: "store-provider:2005377483" } })).toBe(1);
    expect(await join(messagingUid, user.id)).toBe("linked"); // the joined id itself keeps working
  });

  // Regression 2026-12-05: older store records hold the member's central Login id as the
  // notification recipient (reported unreachable by the store channel), or no recipient at all.
  // The hop never appeared for them and every first open became a store review.
  it.each([
    ["the member's central Login id (legacy data)", { lineUserId: loginUid, lineLinkStatus: "LINKED" as const }],
    ["no recipient", {}],
  ])("store-Provider login joins a member whose store record holds %s; never sets or changes a recipient", async (_label, data) => {
    const { user, customer } = await member(data);
    const before = await db!.customer.findUniqueOrThrow({ where: { id: customer.id } });
    expect(await shouldOfferProviderBridge("store", messagingUid)).toBe(true);
    expect(await join(messagingUid, user.id)).toBe("linked");
    expect(await resolveVerifiedLineCustomer("store", messagingUid)).toMatchObject({ id: customer.id, userId: user.id });
    const after = await db!.customer.findUniqueOrThrow({ where: { id: customer.id } });
    expect({ lineUserId: after.lineUserId, lineLinkSource: after.lineLinkSource, lineLinkStatus: after.lineLinkStatus })
      .toEqual({ lineUserId: before.lineUserId, lineLinkSource: before.lineLinkSource, lineLinkStatus: before.lineLinkStatus });
    expect(await db!.account.findUniqueOrThrow({ where: { provider_providerAccountId: { provider: "line", providerAccountId: messagingUid } } }))
      .toMatchObject({ userId: user.id, scope: "store-provider:2005377483" });
    // The central login and its store link are untouched; the central id stays the central one.
    expect(await resolveVerifiedLineCustomer("store", loginUid)).toMatchObject({ id: customer.id, userId: user.id });
    expect((await db!.account.findMany({ where: centralLineAccountWhere(user.id) })).map(row => row.providerAccountId)).toEqual([loginUid]);
    expect(await db!.customer.count()).toBe(1);
    expect(await shouldOfferProviderBridge("store", messagingUid)).toBe(false); // joined: never hops again
  });

  it("a completed store-Provider login closes the member's pending login-review reminder (and only that one)", async () => {
    const { user, customer } = await member({ lineUserId: loginUid, lineLinkStatus: "LINKED" });
    const other = await db!.customer.create({ data: { storeId: "store", name: "他人", phone: "0990000599" } });
    const request = (customerId: string) => db!.storeCustomerRequest.create({ data: { storeId: "store",
      requesterKey: loginReviewRequesterKey("store", customerId), customerId, category: "OTHER",
      summary: "會員專區登入待核對", needKey: "k".repeat(64) } });
    const mine = await request(customer.id); const theirs = await request(other.id);
    const ai = await db!.storeCustomerRequest.create({ data: { storeId: "store", requesterKey: "a".repeat(64), customerId: customer.id,
      category: "OTHER", summary: "其他需求", needKey: "n".repeat(64) } });
    expect(await join(messagingUid, user.id)).toBe("linked");
    const closed = await db!.storeCustomerRequest.findUniqueOrThrow({ where: { id: mine.id } });
    expect(closed).toMatchObject({ status: "DONE", statusByName: "系統（會員已完成 LINE 登入）", revision: 1 });
    expect(closed.history).toEqual([expect.objectContaining({ kind: "status", from: "PENDING", to: "DONE", outcome: "HANDLED" })]);
    expect((await db!.storeCustomerRequest.findUniqueOrThrow({ where: { id: theirs.id } })).status).toBe("PENDING");
    expect((await db!.storeCustomerRequest.findUniqueOrThrow({ where: { id: ai.id } })).status).toBe("PENDING");
  });

  it("a completed join keeps the reminder open while another LINE account's claim on the member is pending", async () => {
    const { user, customer } = await member({ lineUserId: loginUid, lineLinkStatus: "LINKED" });
    const reminder = await db!.storeCustomerRequest.create({ data: { storeId: "store", requesterKey: loginReviewRequesterKey("store", customer.id),
      customerId: customer.id, category: "OTHER", summary: "會員專區登入待核對", needKey: "k".repeat(64) } });
    const claim = (lineUserId: string) => db!.storeMemberConnection.create({ data: { storeId: "store", customerId: customer.id, phone,
      identityProvider: "line", channelKey: "login:2011147985", lineUserId: loginRequestKey("store", lineUserId), verificationCode: "ABC123",
      status: "PENDING", expiresAt: new Date(Date.now() + 3_600_000) } });
    await claim(messagingUid); // the member's own earlier request
    await claim(strangerUid); // someone else claiming the same member
    expect(await join(messagingUid, user.id)).toBe("linked");
    expect((await db!.storeCustomerRequest.findUniqueOrThrow({ where: { id: reminder.id } })).status).toBe("PENDING");
  });

  it("the central-login hop is offered for any unclaimed LINE id, never for one already in use", async () => {
    // Who the member is is decided by the central login on the hop, not by store data.
    expect(await shouldOfferProviderBridge("store", messagingUid)).toBe(true);
    await db!.customer.create({ data: { storeId: "store", name: "非會員", phone: "0990000511", lineUserId: strangerUid, lineLinkStatus: "LINKED" } });
    expect(await shouldOfferProviderBridge("store", strangerUid)).toBe(true); // a hop finds no member and changes nothing
    const { user } = await member({ lineUserId: messagingUid, lineLinkStatus: "LINKED", lineLinkSource: "PHONE" });
    expect(await shouldOfferProviderBridge("store", loginUid)).toBe(false); // already a login
    expect(await join(messagingUid, user.id)).toBe("linked");
    expect(await shouldOfferProviderBridge("store", messagingUid)).toBe(false); // already joined
    expect(await shouldOfferProviderBridge("store", "not-a-line-id")).toBe(false);
  });

  it("LINE trial on the store-Provider channel: accepted only when switched on; the Login id is the store chat id", async () => {
    const issue = async () => {
      const login = await createTrialBookingChatLink({ storeId: "store", channel: "LINE", chatIdentity: messagingUid,
        verifiedLogin: { channelId: "2011147985", lineUserId: messagingUid }, notificationVerified: true });
      return (await resolveTrialBookingChatLink(new URL(login.url).searchParams.get("entry")!))!;
    };
    vi.stubEnv("NEXT_PUBLIC_ZHUBEI_MEMBER_LIFF_ID", "");
    expect((await resolvePublicTrialLoginCustomer({ entry: await issue(), name: "新體驗客", phone: "0990000510" })).status).toBe("conflict");
    vi.stubEnv("NEXT_PUBLIC_ZHUBEI_MEMBER_LIFF_ID", "2011147985-member1");
    try {
      expect((await resolvePublicTrialLoginCustomer({ entry: await issue(), name: "新體驗客", phone: "0990000510" })).status).toBe("resolved");
      const created = await db!.customer.findFirstOrThrow({ where: { phone: "0990000510" } });
      expect(created).toMatchObject({ lineUserId: messagingUid, lineLinkSource: "LOGIN" });
      expect(await isTrustedLineRecipient(db!, created)).toBe(true);
      expect(await db!.account.findUniqueOrThrow({ where: { provider_providerAccountId: { provider: "line", providerAccountId: messagingUid } } }))
        .toMatchObject({ scope: "store-provider:2005377483" });
    } finally { vi.unstubAllEnvs(); }
  });

  describe("store-Provider trial → member login, end to end (2026-12-04 acceptance)", () => {
    const trialEntry = async (lineUserId: string) => {
      const login = await createTrialBookingChatLink({ storeId: "store", channel: "LINE", chatIdentity: lineUserId,
        verifiedLogin: { channelId: "2011147985", lineUserId }, notificationVerified: true });
      return (await resolveTrialBookingChatLink(new URL(login.url).searchParams.get("entry")!))!;
    };
    const counts = async () => ({ users: await db!.user.count(), customers: await db!.customer.count(),
      accounts: await db!.account.count(), links: await db!.customerIdentityLink.count() });

    it("a new trial guest books once, then the same LINE logs straight in; another LINE sees nothing", async () => {
      vi.stubEnv("NEXT_PUBLIC_ZHUBEI_MEMBER_LIFF_ID", "2011147985-member1");
      try {
        const booked = await resolvePublicTrialLoginCustomer({ entry: await trialEntry(messagingUid), name: "新體驗客", phone: "0990000520" });
        expect(booked).toMatchObject({ status: "resolved", customerCreated: true });
        // Member-area login with the same store-Provider id resolves that very record: no form, no phone, no bridge hop.
        const login = await resolveVerifiedLineCustomer("store", messagingUid);
        expect(login).toMatchObject({ id: (booked as { customer: { id: string } }).customer.id, userId: (booked as { ownerId: string }).ownerId });
        expect(await shouldOfferProviderBridge("store", messagingUid)).toBe(false);
        expect(await counts()).toEqual({ users: 1, customers: 1, accounts: 1, links: 1 });
        // A different LINE account on the same phone: no data, no takeover, nothing created.
        expect(await resolveVerifiedLineCustomer("store", strangerUid)).toBeNull();
        // An unclaimed LINE may hop once; the hop finds no member for it and joins nothing.
        expect(await shouldOfferProviderBridge("store", strangerUid)).toBe(true);
        expect((await resolvePublicTrialLoginCustomer({ entry: await trialEntry(strangerUid), name: "新體驗客", phone: "0990000520" })).status).toBe("conflict");
        expect(await counts()).toEqual({ users: 1, customers: 1, accounts: 1, links: 1 });
        // The second LINE can still book as itself with its own phone, as a separate record.
        expect((await resolvePublicTrialLoginCustomer({ entry: await trialEntry(strangerUid), name: "另一位", phone: "0990000521" })).status).toBe("resolved");
        expect((await resolveVerifiedLineCustomer("store", strangerUid))?.id).not.toBe((booked as { customer: { id: string } }).customer.id);
      } finally { vi.unstubAllEnvs(); }
    });

    it("an existing member opening the trial form is stopped without a duplicate record or a changed binding", async () => {
      vi.stubEnv("NEXT_PUBLIC_ZHUBEI_MEMBER_LIFF_ID", "2011147985-member1");
      try {
        const { user, customer } = await member({ lineUserId: messagingUid, lineLinkStatus: "LINKED", lineLinkSource: "CODE" });
        // Already joined through the central-login hop (store-Provider Account on the member's own user).
        await db!.account.create({ data: { userId: user.id, provider: "line", providerAccountId: messagingUid, type: "oauth", scope: "store-provider:2005377483" } });
        const before = await counts();
        for (const phoneInput of [phone, "0990000530"]) {
          expect((await resolvePublicTrialLoginCustomer({ entry: await trialEntry(messagingUid), name: "既有會員", phone: phoneInput })).status).toBe("conflict");
        }
        expect(await counts()).toEqual(before);
        expect(await db!.customer.findUniqueOrThrow({ where: { id: customer.id } })).toMatchObject({ lineUserId: messagingUid, lineLinkSource: "CODE", userId: user.id });
        // The member still logs in to the same record.
        expect((await resolveVerifiedLineCustomer("store", messagingUid))?.id).toBe(customer.id);
      } finally { vi.unstubAllEnvs(); }
    });
  });
});
