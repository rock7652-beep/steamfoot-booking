import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { REVENUE_VALID_WHERE } from "@/lib/booking-constants";

it("counts only money received", () => {
  expect(REVENUE_VALID_WHERE).toEqual({ status: "SUCCESS", paymentStatus: { in: ["SUCCESS", "CONFIRMED"] } });
});

it("no revenue query filters by transaction status alone, which would count an unconfirmed transfer", () => {
  const files = execFileSync("git", ["grep", "-l", "status: REVENUE_VALID_STATUS", "--", "src/server", "src/app", "src/lib"], { encoding: "utf8" })
    .trim().split("\n").filter((file) => file !== "src/lib/booking-constants.ts");
  const bare = files.flatMap((file) => readFileSync(file, "utf8").split("status: REVENUE_VALID_STATUS").slice(1)
    // The query either filters or reads paymentStatus itself (the revenue mix shows pending money separately).
    .filter((after) => !after.slice(0, 400).includes("paymentStatus")).map(() => file));
  expect(bare).toEqual([]);
});
