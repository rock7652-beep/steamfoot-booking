import { notFound } from "next/navigation";
import { getStoreContext } from "@/lib/store-context";
import { auth } from "@/lib/auth";
import { authorizeMessengerMember } from "@/server/services/messenger-member-session";
import { MessengerConsent } from "./consent";

export default async function MessengerMemberPage({ searchParams }: { searchParams: Promise<{ ticket?: string }> }) {
  const ctx = await getStoreContext();
  const user = (await auth())?.user;
  if (
    !ctx ||
    !user ||
    user.role !== "CUSTOMER" ||
    user.storeId !== ctx.storeId ||
    user.id !== process.env.MESSENGER_MEMBER_PILOT_USER_ID ||
    ctx.storeId !== process.env.STORE_AI_MESSENGER_STORE_IDS
  )
    notFound();
  const ticket = (await searchParams).ticket ?? "";
  async function change(revoke: boolean) {
    "use server";
    try {
      const active = await getStoreContext();
      if (!active || active.storeId !== ctx!.storeId || typeof revoke !== "boolean") return false;
      return await authorizeMessengerMember(active.storeId, active.storeSlug, ticket, revoke);
    } catch {
      return false;
    }
  }
  return <MessengerConsent hasTicket={!!ticket} change={change} />;
}
