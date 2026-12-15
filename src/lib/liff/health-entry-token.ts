// Only a captured in-document click can trigger a fresh LINE launch.
// Direct links and the new document cannot trigger another launch.
export async function healthEntryToken(
  source: string | undefined, liffId: string, signal: AbortSignal,
  read: () => string | null, launch: (url: string) => void,
) {
  const current = () => {
    try { return read(); } catch { return null; }
  };
  const first = current();
  if (first || signal.aborted || !["member_nav", "member_home", "member_link"].includes(source ?? "")) return first;
  await new Promise<void>(resolve => setTimeout(resolve, 350));
  if (signal.aborted) return null;
  const next = current();
  if (next || !/^\d+-[A-Za-z0-9]+$/.test(liffId)) return next;
  launch("https://liff.line.me/" + liffId + "/health");
  return null;
}
