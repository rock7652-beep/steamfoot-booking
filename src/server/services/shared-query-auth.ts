import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";

const grants = z.array(z.object({
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  storeId: z.string().trim().min(1),
}).strict()).min(1);

export function authorizedStore(request: Request, config: string) {
  const token = /^Bearer ([A-Za-z0-9_-]{43,128})$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return null;
  const rows = grants.parse(JSON.parse(config));
  const digest = createHash("sha256").update(token).digest("hex");
  const matches = rows.filter(row => row.sha256 === digest);
  return matches.length === 1 ? matches[0].storeId : null;
}

export function reply(status: number, data: object) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store", Vary: "Authorization" } });
}
