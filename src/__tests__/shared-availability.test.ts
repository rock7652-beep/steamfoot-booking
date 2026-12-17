import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/v1/availability/route";
import { addTaiwanDuration, toLocalDateStr } from "@/lib/date-utils";

const db = vi.hoisted(() => ({ findUnique: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { store: db } }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
const token = randomBytes(32).toString("base64url");
const sha256 = createHash("sha256").update(token).digest("hex");
const grant = { storeId: "store-a", sha256 };
const today = toLocalDateStr();
const query = (search: string, key = token) => GET(new Request("https://example.invalid/api/v1/availability?" + search,
  { headers: { authorization: "Bearer " + key } }));
beforeEach(() => {
  db.findUnique.mockReset();
  vi.stubEnv("STEAMFOOT_QUERY_GRANTS", JSON.stringify([grant]));
});
afterEach(() => vi.unstubAllEnvs());

it("is off without a deployment grant", async () => {
  vi.stubEnv("STEAMFOOT_QUERY_GRANTS", "");
  expect((await query("date=" + today)).status).toBe(404);
});
it("rejects missing and unknown keys before database reads", async () => {
  for (const key of ["", randomBytes(32).toString("base64url")])
    expect((await query("date=" + today, key)).status).toBe(401);
  expect(db.findUnique).not.toHaveBeenCalled();
});
it("rejects ambiguous grants", async () => {
  vi.stubEnv("STEAMFOOT_QUERY_GRANTS", JSON.stringify([grant, { ...grant, storeId: "other" }]));
  expect((await query("date=" + today)).status).toBe(401);
  expect(db.findUnique).not.toHaveBeenCalled();
});
it.each(["", "date=2027-02-29", "date=" + addTaiwanDuration(today, -1, "DAY"),
  "date=" + addTaiwanDuration(today, 63, "DAY"), "date=" + today + "&storeId=other",
  "date=" + today + "&date=" + today, "date=" + today + "&customerId=abc"])("rejects %s", async search => {
  expect((await query(search)).status).toBe(400);
  expect(db.findUnique).not.toHaveBeenCalled();
});
it("fails closed without exposing sensitive errors or caching", async () => {
  db.findUnique.mockRejectedValueOnce(new Error("private data"));
  const result = await query("date=" + today);
  expect(result.status).toBe(503);
  expect(result.headers.get("cache-control")).toContain("no-store");
  expect(await result.text()).not.toContain("private");
});
