// The disposable PostgreSQL tests build the schema with `prisma db push`, which omits CHECK constraints added in
// migrations. Every category the code can write must be allowed by the latest production migration's constraint
// (2026-12-05: MEMBER_LOGIN_REVIEW was rejected in production and login confirmations got no store reminder).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { CUSTOMER_REQUEST_CATEGORIES, MEMBER_LOGIN_REVIEW_CATEGORY } from "@/lib/customer-request-categories";

it("the latest StoreCustomerRequest category CHECK allows every category the code writes", () => {
  const dir = join(process.cwd(), "prisma/migrations");
  const latest = readdirSync(dir).sort().map((name) => {
    try { return readFileSync(join(dir, name, "migration.sql"), "utf8"); } catch { return ""; }
  }).filter((sql) => /StoreCustomerRequest[\s\S]*"category"[^\n]*IN \(/.test(sql)).at(-1);
  const allowed = [...(latest ?? "").matchAll(/"category" IN \(([^)]*)\)/g)].at(-1)?.[1].match(/'([A-Z_]+)'/g)?.map((v) => v.slice(1, -1));
  expect(allowed).toBeDefined();
  for (const category of [...Object.keys(CUSTOMER_REQUEST_CATEGORIES), MEMBER_LOGIN_REVIEW_CATEGORY]) {
    expect(allowed).toContain(category);
  }
});
