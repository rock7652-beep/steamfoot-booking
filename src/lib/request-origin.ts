/** Browsers set Sec-Fetch-Site / Origin themselves; a cross-site page cannot forge them. */
function requestOriginHost(req: Request): string | null {
  try { const origin = req.headers.get("origin"); return origin ? new URL(origin).host : null; } catch { return "invalid"; }
}

function isOwnHost(req: Request, host: string): boolean {
  return [req.headers.get("host"), req.headers.get("x-forwarded-host")].some(own => own === host);
}

/** A browser request from another site (login CSRF). Header-less clients carry no victim cookie. */
export function isCrossSiteRequest(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return true;
  const originHost = requestOriginHost(req);
  return originHost !== null && !isOwnHost(req, originHost);
}

/** Positive proof the page itself sent this; required before a cookie is used as evidence. */
export function isSameOriginRequest(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const originHost = requestOriginHost(req);
  return originHost !== null && isOwnHost(req, originHost);
}

export function readRequestCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim() || null;
  }
  return null;
}
