import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { TrialBookingChannel } from "@prisma/client";
import { prisma } from "@/lib/db";
import { deriveBaseUrl } from "@/lib/base-url";
import {
  decryptDigitalButlerValue,
  encryptDigitalButlerValue,
  hashDigitalButlerSensitiveValue,
} from "@/lib/digital-butler-crypto";

const LINK_TTL_MS = 30 * 60 * 1000;
const LOGIN_PROOF_PREFIX = "verified-trial-login-v1:";
export type TrialLoginProof = { channelId: string; lineUserId: string };
const SUPPORTED_PUBLIC_BOOKING_STORE_SLUGS = new Set([
  "zhubei",
  "hsinchu",
  "taichung",
]);

function prismaBytes(value: Uint8Array): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(value);
}

function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Issues an opaque, one-time booking entry link. Never log the return value. */
export async function createTrialBookingChatLink(input: {
  storeId: string;
  channel: TrialBookingChannel;
  chatIdentity: string;
  /** Internal only: issued by the ID-token verification route, never a webhook. */
  verifiedLogin?: TrialLoginProof;
  notificationVerified?: boolean;
  /** Internal only: the store Messaging id proven by a one-time chat entry the
   * same visitor opened before this LINE Login (different-Provider stores). */
  notificationLineUserId?: string;
  now?: Date;
}): Promise<{ url: string; expiresAt: Date }> {
  const store = await prisma.store.findUnique({
    where: { id: input.storeId },
    select: { slug: true, industryModule:true },
  });
  if (!store || (!SUPPORTED_PUBLIC_BOOKING_STORE_SLUGS.has(store.slug) && store.industryModule!=="BEAUTY" && store.industryModule!=="COURSE")) {
    throw new Error("TRIAL_BOOKING_STORE_NOT_SUPPORTED");
  }
  if (store.industryModule === "COURSE") {
    const { requireSportsPublicTrialStore } = await import("./sports-public-trial-store");
    await requireSportsPublicTrialStore(store.slug);
  }

  const now = input.now ?? new Date();
  const token = randomBytes(32).toString("base64url");
  // Bind the version into the token hash. Old deployments reject the 3-part
  // capability, and removing its suffix cannot redeem it after a rollback.
  const tokenSecret = input.verifiedLogin ? `${token}.login1` : token;
  if (input.verifiedLogin && (input.channel !== "LINE" || store.industryModule !== "STEAMFOOT" ||
      !/^\d+$/.test(input.verifiedLogin.channelId) || !/^U[0-9a-f]{32}$/.test(input.verifiedLogin.lineUserId) ||
      input.chatIdentity !== input.verifiedLogin.lineUserId)) throw new Error("TRIAL_LOGIN_PROOF_INVALID");
  if (input.notificationLineUserId !== undefined && (!input.verifiedLogin || !/^U[0-9a-f]{32}$/.test(input.notificationLineUserId))) {
    throw new Error("TRIAL_LOGIN_PROOF_INVALID");
  }
  const identity = input.verifiedLogin ? LOGIN_PROOF_PREFIX + JSON.stringify({
    ...input.verifiedLogin, notificationVerified: input.notificationVerified === true,
    ...(input.notificationLineUserId ? { notificationLineUserId: input.notificationLineUserId } : {}),
  }) : input.chatIdentity;
  const encrypted = encryptDigitalButlerValue(identity);
  const link = await prisma.trialBookingLink.create({
    data: {
      storeId: input.storeId,
      channel: input.channel,
      identityHash: hashDigitalButlerSensitiveValue(identity),
      identityCiphertext: prismaBytes(encrypted.ciphertext),
      identityIv: prismaBytes(encrypted.iv),
      identityAuthTag: prismaBytes(encrypted.authTag),
      identityKeyVersion: encrypted.keyVersion,
      tokenHash: hashToken(tokenSecret),
      expiresAt: new Date(now.getTime() + LINK_TTL_MS),
    },
    select: { id: true, expiresAt: true },
  });
  const url = new URL(store.industryModule==="COURSE"?`/sports-trial/${store.slug}`:store.industryModule==="BEAUTY"?`/beauty-trial/${store.slug}`:`/pricing/experience/${store.slug}/book`, deriveBaseUrl());
  url.searchParams.set("entry", `${link.id}.${tokenSecret}`);
  return { url: url.toString(), expiresAt: link.expiresAt };
}

export type TrialBookingChatLinkContext = {
  linkId: string;
  storeId: string;
  channel: TrialBookingChannel;
  chatIdentity: string;
  verifiedLogin?: TrialLoginProof;
  notificationVerified?: boolean;
  /** Store Messaging id proven by the chat entry this Login visit came from. */
  notificationLineUserId?: string;
};

/** Resolves without consuming; booking creation consumes it atomically. */
export async function resolveTrialBookingChatLink(
  token: string,
  now = new Date(),
  committedReservation = false,
): Promise<TrialBookingChatLinkContext | null> {
  const parts = token.split(".");
  if (parts.length !== 2 && !(parts.length === 3 && parts[2] === "login1")) return null;
  const [linkId, secret] = parts;
  if (!linkId || !secret) return null;
  const link = await prisma.trialBookingLink.findUnique({
    where: { id: linkId },
    select: {
      id: true,
      storeId: true,
      channel: true,
      tokenHash: true,
      expiresAt: true,
      consumedAt: true,
      identityCiphertext: true,
      identityIv: true,
      identityAuthTag: true,
      identityKeyVersion: true,
    },
  });
  // Completed-entry reads are internal recovery only. Callers must first
  // prove the exact committed command's actor hash and booking/store scope.
  // Default reads still reject consumed/expired entries for every booking.
  if (!link || link.expiresAt <= now || (committedReservation ? !link.consumedAt : link.consumedAt)) return null;
  const expected = Buffer.from(link.tokenHash, "hex");
  const received = Buffer.from(hashToken(parts.slice(1).join(".")), "hex");
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
  try {
    const identity = decryptDigitalButlerValue({
      ciphertext: Buffer.from(link.identityCiphertext), iv: Buffer.from(link.identityIv),
      authTag: Buffer.from(link.identityAuthTag), keyVersion: link.identityKeyVersion as "v1",
    });
    let proof: TrialLoginProof | undefined;
    let notificationVerified: boolean | undefined;
    let notificationLineUserId: string | undefined;
    if (identity.startsWith(LOGIN_PROOF_PREFIX)) {
      if (parts.length !== 3) return null;
      const payload = JSON.parse(identity.slice(LOGIN_PROOF_PREFIX.length));
      if (link.channel !== "LINE" || typeof payload.channelId !== "string" || !/^\d+$/.test(payload.channelId) ||
          typeof payload.lineUserId !== "string" || !/^U[0-9a-f]{32}$/.test(payload.lineUserId) || typeof payload.notificationVerified !== "boolean") return null;
      proof = { channelId: payload.channelId, lineUserId: payload.lineUserId };
      notificationVerified = payload.notificationVerified;
      if (payload.notificationLineUserId !== undefined) {
        if (typeof payload.notificationLineUserId !== "string" || !/^U[0-9a-f]{32}$/.test(payload.notificationLineUserId)) return null;
        notificationLineUserId = payload.notificationLineUserId;
      }
    }
    if (parts.length === 3 && !proof) return null;
    if (proof) {
      const store = await prisma.store.findUnique({ where: { id: link.storeId }, select: { slug: true, industryModule: true } });
      if (store?.industryModule !== "STEAMFOOT" || !SUPPORTED_PUBLIC_BOOKING_STORE_SLUGS.has(store.slug)) return null;
    }
    return {
      linkId: link.id,
      storeId: link.storeId,
      channel: link.channel,
      chatIdentity: proof?.lineUserId ?? identity,
      ...(proof ? { verifiedLogin: proof, notificationVerified, ...(notificationLineUserId ? { notificationLineUserId } : {}) } : {}),
    };
  } catch {
    return null;
  }
}

export { LINK_TTL_MS };

/**
 * Consumes a plain chat entry (issued only into this store's one-to-one chat)
 * and returns the Messaging id it was issued to. Used once, when the same
 * visitor continues into LINE Login, so the two ids can be joined without
 * assuming that different LINE Provider ids belong to one person.
 */
export async function claimChatEntryNotificationIdentity(token: string, storeId: string, now = new Date()): Promise<string | null> {
  const context = await resolveTrialBookingChatLink(token, now);
  if (!context || context.storeId !== storeId || context.channel !== "LINE" || context.verifiedLogin ||
      !/^U[0-9a-f]{32}$/.test(context.chatIdentity)) return null;
  const consumed = await prisma.trialBookingLink.updateMany({
    where: { id: context.linkId, storeId, consumedAt: null, expiresAt: { gt: now }, bookingId: null },
    data: { consumedAt: now },
  });
  return consumed.count === 1 ? context.chatIdentity : null;
}
