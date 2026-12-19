import { notFound } from "next/navigation";
import { PageHeader, PageShell } from "@/components/desktop";
import { isStoreAiReplyLink } from "@/lib/store-ai-reply-path";
import { readStoreAiReplyAction } from "@/server/actions/store-ai-manual-reply";
import { ReplyComposer } from "./reply-composer";

export const dynamic = "force-dynamic";

export default async function StoreAiReplyPage({ searchParams }: { searchParams: Promise<{ thread?: string }> }) {
  const { thread } = await searchParams;
  if (!isStoreAiReplyLink(thread)) notFound();
  const initial = await readStoreAiReplyAction(thread);
  if (!initial) notFound();
  return (
    <PageShell compact>
      <PageHeader compact title="回覆顧客" subtitle={initial.storeName} />
      <ReplyComposer key={thread} thread={thread} initial={initial} />
    </PageShell>
  );
}
