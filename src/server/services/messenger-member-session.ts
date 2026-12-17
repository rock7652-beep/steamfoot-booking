import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { liffMemberResumeHref } from "@/lib/customer-resume-path";
import { resolveCentralMemberLiffId } from "@/lib/store-resolver";
import { resolveMessengerOutboundPage } from "@/lib/messenger-outbound-page";
import { encryptDigitalButlerValue, decryptDigitalButlerValue } from "@/lib/digital-butler-crypto";
import { runAsVerifiedChannelCustomer, verifiedChannelCustomer } from "@/lib/verified-channel-customer";
import { sharedMemberAccess } from "./shared-member-access";
import { withMessengerTest } from "./messenger-private-test";
import { pilotKey } from "./messenger-pilot";

const hash = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const random = () => randomBytes(32).toString("base64url");
const token = z.string().regex(/^[a-zA-Z0-9_-]{43}$/);
const session = z.object({
  binding: z.string(),
  customerId: z.string(),
  started: z.number(),
  sessionId: token,
  pending: z
    .object({ button: token, operation: z.record(z.string(), z.unknown()), confirmation: token, expires: z.number() })
    .optional(),
});
type Session = z.infer<typeof session>;
export type Channel = { storeId: string; storeSlug: string; pageId: string; senderId: string; occurredAt: Date };

function seal(data: Session) {
  const v = encryptDigitalButlerValue(JSON.stringify(data));
  return {
    ciphertext: v.ciphertext.toString("base64url"),
    iv: v.iv.toString("base64url"),
    tag: v.authTag.toString("base64url"),
  };
}
function open(data: unknown) {
  const v = z.object({ ciphertext: z.string(), iv: z.string(), tag: z.string() }).parse(data);
  return session.parse(
    JSON.parse(
      decryptDigitalButlerValue({
        ciphertext: Buffer.from(v.ciphertext, "base64url"),
        iv: Buffer.from(v.iv, "base64url"),
        authTag: Buffer.from(v.tag, "base64url"),
        keyVersion: "v1",
      }),
    ),
  );
}

// The existing single-PSID pilot and a separately configured login must BOTH match.
// No PSID, names or phone numbers are mapped to accounts by the model.
async function scope(storeId: string, slug: string, channel?: Channel) {
  const key = process.env.STORE_AI_MESSENGER_PILOT_KEY?.trim();
  const userId = process.env.MESSENGER_MEMBER_PILOT_USER_ID?.trim();
  if (!userId || !key || !/^[a-f0-9]{64}$/.test(key) || process.env.STORE_AI_MESSENGER_STORE_IDS?.trim() !== storeId)
    return null;
  const page = await resolveMessengerOutboundPage(storeId, slug);
  if (
    !page.ready ||
    (channel &&
      (channel.pageId !== page.pageId || pilotKey(process.env, storeId, page.pageId, channel.senderId) !== key))
  )
    return null;
  const revision = page.authorization === "legacy" ? "legacy" : page.authorization.revision;
  const version = process.env.MESSENGER_TEST_SETTINGS_REVISION;
  const snapshot = version ? await prisma.storeAiButlerSetting.findUnique({
    where: { storeId }, select: { enabled: true, updatedAt: true },
  }) : null;
  const namespace = version && snapshot && !snapshot.enabled && snapshot.updatedAt.toISOString() === version
    ? "msgr-member-test:" + version : "msgr-member-v1";
  const identity = await prisma.customerIdentityLink.findFirst({
    where: { storeId, userId, provider: "line", customer: { userId, storeId, mergedIntoCustomerId: null } },
    select: { id: true, customerId: true, providerAccountId: true, lineUserId: true },
  });
  if (!identity) return null;
  const binding = hash("persistent-v2", namespace, storeId, page.pageId, revision, key, userId,
    identity.id, identity.customerId, identity.providerAccountId, identity.lineUserId ?? "");
  return { storeId, userId, binding, scopeKey: hash("member-link-v2", storeId, userId) };
}

export async function memberLoginLink(c: Channel) {
  const s = await scope(c.storeId, c.storeSlug, c);
  if (!s) return null;
  const liffId = await resolveCentralMemberLiffId(c.storeSlug);
  if (!liffId) return null;
  const ticket = random();
  const scopeKey = hash("start", s.scopeKey);
  const data = { state: { digest: hash(s.binding, ticket) }, expiresAt: new Date(Date.now() + 300_000) };
  await prisma.storeAiConversation.upsert({
    where: { scopeKey },
    create: { scopeKey, storeId: c.storeId, ...data },
    update: { ...data, revision: { increment: 1 } },
  });
  return liffMemberResumeHref(liffId, c.storeSlug,
    "/s/" + c.storeSlug + "/member-link/messenger?ticket=" + ticket, "web");
}

// Invoked only by an explicit authenticated Server Action. GET and link previews never grant access.
export async function authorizeMessengerMember(storeId: string, slug: string, ticket: string, revoke = false) {
  if (verifiedChannelCustomer()) return false;
  const { auth } = await import("@/lib/auth");
  const user = (await auth())?.user;
  if (!user?.id || user.role !== "CUSTOMER" || user.id !== process.env.MESSENGER_MEMBER_PILOT_USER_ID ||
      user.storeId !== storeId || storeId !== process.env.STORE_AI_MESSENGER_STORE_IDS) return false;
  const scopeKey = hash("member-link-v2", storeId, user.id);
  const start = hash("start", scopeKey);
  if (revoke) {
    await prisma.storeAiConversation.deleteMany({ where: { storeId, scopeKey: { in: [start, scopeKey] } } });
    return true;
  }
  const s = await scope(storeId, slug);
  if (!s || s.userId !== user.id) return false;
  if (!token.safeParse(ticket).success) return false;
  const access = await withMessengerTest(storeId, () => sharedMemberAccess(storeId));
  if (!access || access.userId !== s.userId || access.member.storeSlug !== slug)
    return false;
  const data = {
    state: seal({ binding: s.binding, customerId: access.member.customerId, started: Date.now(), sessionId: random() }),
    expiresAt: new Date("9999-12-31T00:00:00.000Z"), // No periodic expiry. Revalidate the binding on every use.
  };
  return prisma.$transaction(async (tx) => {
    const used = await tx.storeAiConversation.deleteMany({
      where: { storeId, scopeKey: start, state: { equals: { digest: hash(s.binding, ticket) } }, expiresAt: { gt: new Date() } },
    });
    if (used.count !== 1) return false;
    await tx.storeAiConversation.upsert({
      where: { scopeKey: s.scopeKey },
      create: { scopeKey: s.scopeKey, storeId, ...data },
      update: { ...data, revision: { increment: 1 } },
    });
    return true;
  });
}

export async function messengerSession(c: Channel) {
  const s = await scope(c.storeId, c.storeSlug, c);
  if (!s) return null;
  const row = await prisma.storeAiConversation.findFirst({
    where: { storeId: c.storeId, scopeKey: s.scopeKey, expiresAt: { gt: new Date() } },
  });
  if (!row) return null;
  const data = open(row.state);
  if (data.binding !== s.binding) {
    await prisma.storeAiConversation.deleteMany({ where: { storeId: c.storeId, scopeKey: s.scopeKey,
      revision: row.revision, state: { equals: row.state! } } });
    return null;
  }
  if (!(c.occurredAt.getTime() >= data.started) || Date.now() - c.occurredAt.getTime() > 300_000) return null;
  const asMember = <T>(work: () => Promise<T>) =>
    runAsVerifiedChannelCustomer(
      { userId: s.userId, customerId: data.customerId, storeId: c.storeId, storeSlug: c.storeSlug, name: "" },
      work,
    );
  const member = await asMember(() => sharedMemberAccess(c.storeId));
  if (!member || member.member.storeSlug !== c.storeSlug) return null;
  const where = { scopeKey: s.scopeKey, storeId: c.storeId, revision: row.revision, state: { equals: row.state! } };
  const update = async (pending?: Session["pending"]) => {
    const result = await prisma.storeAiConversation.updateMany({
      where: { ...where, expiresAt: { gt: new Date() } },
      data: { state: seal({ ...data, pending }), revision: { increment: 1 } },
    });
    return result.count === 1;
  };
  return { asMember, update, data, random, capabilities: member.settings.capabilities };
}
