export const STORE_AI_REPLY_PATH = "/dashboard/digital-butler/reply";

export function isStoreAiReplyLink(value: unknown): value is string {
  return typeof value === "string" && /^aiown:t:[A-Za-z0-9_-]{40,400}$/.test(value);
}
