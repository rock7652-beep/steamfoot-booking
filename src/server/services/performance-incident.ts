import "server-only";
import { after } from "next/server";

// This is an incident threshold, not a page SLA or a user-facing timeout.
const INTERACTIVE_SLOW_MS = 3_000;
const BACKGROUND_SLOW_MS = 10_000;
const background = new Set(["reminders.line-health", "steamfoot.complete.notifications"]);
const WINDOW_MS = 15 * 60_000;
const allowed = new Set([
  "settings.layout", "settings.hub", "settings.save", "store.switch.hq", "store.switch.owner",
  "liff.home.access", "liff.home.summary", "booking.detail", "customer-drawer-summary-phases",
  "liff.exchange", "steamfoot.refresh", "reminders.line-health", "steamfoot.complete",
  "steamfoot.complete.notifications", "steamfoot.revert", "customer-drawer-primary-phases",
  "steamfoot.trialCorrection", "booking.detail.http", "steamfoot.slots", "steamfoot.noShow",
  "steamfoot.trialPayment", "quick-cashbook.authorization", "course.member.portal",
  "liff.entry.public_context", "course-member-page", "customer-primary-read",
  "steamfoot.month.compute", "steamfoot.page.shell", "steamfoot.page.data",
  "steam-reminders.read", "course-reminders.read", "roster-customer-read",
  "customer-drawer-primary", "customer-drawer-summary", "course.enroll.series", "/dashboard/reports",
  "/dashboard/reconciliation", "/dashboard/duty", "/dashboard/bookings", "/dashboard/customers/[id]",
]);
const seen = new Map<string, number>();

/** Existing HQ incident journal; no new collector, poll, migration or write on the normal path.
 * Fixed labels only. A slow success is not a business failure and is never retried.
 */
export function reportSlowOperation(operation: string, durationMs: number) {
  if (process.env.VERCEL_ENV !== "production" || !Number.isFinite(durationMs)) return;
  const label = operation.startsWith("/dashboard/customers/") ? "/dashboard/customers/[id]" : operation;
  if (!allowed.has(label) || durationMs < (background.has(label)?BACKGROUND_SLOW_MS:INTERACTIVE_SLOW_MS)) return;
  const bucket = Math.floor(Date.now() / WINDOW_MS);
  if (seen.get(label) === bucket) return;
  seen.set(label, bucket);
  try {
    after(async () => {
      try {
        const { prisma } = await import("@/lib/db");
        const source = "效能 · " + label;
        const ref = "slow:" + bucket;
        await prisma.$executeRaw`INSERT INTO "OpsIncidentSignal"(scope,source,code,ref,"at",ok)
          VALUES ('',${source},'SLOW_OPERATION',${ref},timezone('UTC',now()),false)
          ON CONFLICT DO NOTHING`;
      } catch {
        // The existing timing log remains the evidence when journal storage is unavailable.
        console.warn("[PERFORMANCE_INCIDENT] journal unavailable", label);
      }
    });
  } catch {
    // No request context (e.g. a script) must not affect the operation.
    if (seen.get(label) === bucket) seen.delete(label);
  }
}
