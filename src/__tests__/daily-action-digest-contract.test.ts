import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();

function source(path: string): string {
  return readFileSync(resolve(root, path), "utf8");
}

describe("daily action digest source contract", () => {
  it("runs at 09:00 Taiwan time and sends only one combined digest", () => {
    const vercel = source("vercel.json");
    const service = source("src/server/services/daily-action-digest.ts");
    const notification = source("src/server/services/store-manager-line-notifications.ts");

    expect(vercel).toContain('"path": "/api/cron/daily-action-digest"');
    expect(vercel).toContain('"schedule": "0 1 * * *"');
    expect(service).toContain("pendingPaymentCount + incompleteServiceCount + waitingSupportCount === 0");
    expect(service).toContain('type: "DAILY_ACTION_DIGEST"');
    expect(notification).toContain("☀️ 今日待辦");
    // P3-2: the count lines are shared by every module (美業 included).
    const todo = source("src/server/services/daily-todo.ts");
    expect(notification).toContain("dailyTodoLines(");
    expect(todo).toContain("待確認付款");
    expect(todo).toContain("昨日未完成服務");
    expect(todo).toContain("尚未接手客服");
    expect(service).toContain('nulls: "last"');
    expect(service).toContain('{ createdAt: "desc" }');
  });

  it("protects the cron route and isolates failures by store", () => {
    const route = source("src/app/api/cron/daily-action-digest/route.ts");
    const service = source("src/server/services/daily-action-digest.ts");

    expect(route).toContain("CRON_SECRET");
    expect(route).toContain("Unauthorized");
    expect(service).toContain("for (const store of stores)");
    expect(service).toContain("[DailyActionDigest] store failed");
    // AI 數位店長日報 is its own notification, sent at 22:00 by its own cron; its delivery failures count in the cron
    // result (Codex P2), and one store's failure never stops the others.
    const reportRoute = source("src/app/api/cron/store-manager-report/route.ts");
    expect(reportRoute).toContain("CRON_SECRET");
    expect(reportRoute).toContain("runStoreManagerReports");
    expect(service).toContain('type: "STORE_MANAGER_REPORT"');
    expect(service).toContain("if (sent.failed) result.failed += 1;");
    expect(service).toContain("[StoreManagerReport] store failed");
    // One notification a day: the 09:00 digest skips only recipients last night's 22:00 report carried the to-dos to.
    expect(service).toContain("mergedReportEventKey: storeManagerReportEventKey(store.id, lastNight)");
    expect(service).toContain("mergedReportSentFrom: storeManagerReportEveningFrom(lastNight).toISOString()");
    expect(service).toContain('delivery.status === "failed" || (delivery.status === "sent" && delivery.failedCount > 0)');
  });
});
