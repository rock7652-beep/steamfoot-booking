// Diagnostic hints only. No referrer, URL, token or customer supplied by the
// browser is evidence of identity. Only the exchange can establish identity.
const pages = ["home","health","bookings","member-booking","profile","wallets","onboarding","public-trial","trial-booking","resume","provider-join","other"];
const sources = ["member_home","member_nav","member_link","rich_menu","unknown"];
export function readEntryTrace(headers: Headers) {
  const reference = headers.get("x-entry-ref") ?? "";
  const source = headers.get("x-entry-source") ?? "";
  const page = headers.get("x-entry-page") ?? "";
  const elapsed = headers.get("x-entry-ms") ?? "";
  if (!/^[0-9a-f]{8}$/.test(reference) || !sources.includes(source) || !pages.includes(page)
    || !/^\d{1,6}$/.test(elapsed)) return undefined;
  return { reference, source, page, elapsedMs: Number(elapsed) };
}

function pageOf(path: string) {
  const name = path.split("/")[4] || "home";
  return pages.includes(name) ? name : "other";
}
function start(path: string, source: string) {
  const reference = crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, "0");
  return { path, source, reference, page: pageOf(path), at: Date.now() };
}
type Trace = ReturnType<typeof start>;
// The LINE primary redirect arrives at the LIFF root before its SDK opens
// the destination. Never log the raw state or use it as a redirect here.
export function taggedHealthState(value: string | string[] | undefined) {
  if (typeof value !== "string" || value.length > 1024) return false;
  try {
    const state = /^%2f/i.test(value) ? decodeURIComponent(value) : value;
    if (!state.startsWith("/health?")) return false;
    const tags = new URL(state, "https://liff.invalid").searchParams.getAll("entry");
    return tags.length === 1 && tags[0] === "rich_menu";
  } catch { return false; }
}

let current: Trace | undefined;
let pending: Trace | undefined;

export function entryTrace(store: string) {
  try {
    const path = window.location.pathname;
    if (path.split("/")[1] !== "s" || path.split("/")[2] !== store || path.split("/")[3] !== "liff") return;
    if (pending && (Date.now() < pending.at || Date.now() - pending.at >= 30000)) pending = undefined;
    if (pending?.path === path) {
      current = pending;
      pending = undefined;
    }
    if (pending && pending.path !== path && current?.path !== path) pending = undefined;
    if (current?.path !== path) {
      const params = new URLSearchParams(window.location.search);
      const tags = params.getAll("entry");
      const state = params.getAll("liff.state");
      const primary = pageOf(path) === "home" && state.length === 1 && taggedHealthState(state[0]);
      const tagged = !state.length && tags.length === 1 && tags[0] === "rich_menu";
      current = start(path, tagged || primary ? "rich_menu" : "unknown");
    }
    return current;
  } catch { return; }
}
export function entryHeaders(trace?: Trace): Record<string,string> {
  if (!trace) return {};
  return { "x-entry-ref": trace.reference, "x-entry-source": trace.source,
    "x-entry-page": trace.page, "x-entry-ms": String(Math.min(999999, Math.max(0, Date.now()-trace.at))) };
}

export function watchMemberLinks(store: string) {
  const click = (e: MouseEvent) => {
    try {
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target instanceof Element ? e.target.closest("a") : null;
      if (!link || link.target || link.hasAttribute("download") || link.origin !== location.origin) return;
      const root = "/s/" + store + "/liff";
      if (!(link.pathname === root || link.pathname.startsWith(root + "/")) || link.pathname === location.pathname) return;
      pending = start(link.pathname, link.closest("nav") ? "member_nav" :
        location.pathname === root ? "member_home" : "member_link");
      // A click is not a completed navigation. Do not attach cookies or a member.
      void fetch("/api/liff/entry-click", { method: "POST", headers: entryHeaders(pending),
        credentials: "omit", referrerPolicy: "no-referrer", keepalive: true }).catch(() => {});
    } catch { /* diagnostics must not block navigation */ }
  };
  document.addEventListener("click", click, true);
  return () => document.removeEventListener("click", click, true);
}
