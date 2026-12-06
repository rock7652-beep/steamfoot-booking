import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FEATURES, hasFeature } from "@/lib/feature-flags";
import {
  defaultAiButlerSettings, describeAiButlerHours, isAiButlerOnDuty, parseAiButlerSettings, type AiButlerServiceHours,
} from "@/lib/ai-butler-settings";

const m = vi.hoisted(() => ({ grant: vi.fn(), store: vi.fn() }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn }));
vi.mock("@/lib/db", () => ({ prisma: { store: { findUnique: m.store }, storeFeatureEntitlement: { findUnique: m.grant } } }));
vi.mock("@/lib/store-plan", () => ({ getCurrentStoreForPlan: vi.fn(), getStoreForPlanByStoreId: vi.fn() }));
import { getStoreFeaturePresentation, hasStoreFeature } from "@/lib/feature-gate";

beforeEach(() => { vi.resetAllMocks(); vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-30T04:00:00Z")); m.store.mockResolvedValue({ industryModule: "STEAMFOOT" }); });
afterEach(() => vi.useRealTimers());

it.each(["EXPERIENCE", "BASIC", "GROWTH", "ALLIANCE"] as const)("%s (SaaS plan or trial) never includes the AI product", (plan) => {
  expect(hasFeature(plan, FEATURES.AI_BUTLER)).toBe(false);
});

it.each([
  [null, false, "HIDDEN"],
  [{ status: "ENABLED", startsAt: null, expiresAt: null }, true, "ENABLED"],
  [{ status: "LOCKED", startsAt: null, expiresAt: null }, false, "LOCKED"],
  [{ status: "HIDDEN", startsAt: null, expiresAt: null }, false, "HIDDEN"],
  [{ status: "ENABLED", startsAt: null, expiresAt: new Date("2026-11-01") }, false, "LOCKED"],
] as const)("applies only the HQ grant %j", async (grant, enabled, presentation) => {
  m.grant.mockResolvedValue(grant);
  expect(await hasStoreFeature("store-a", FEATURES.AI_BUTLER)).toBe(enabled);
  expect(await getStoreFeaturePresentation("store-a", FEATURES.AI_BUTLER)).toBe(presentation);
});

it("defaults to off, 24h once enabled, adaptive style, lookups and reversible booking help", () => {
  const d = defaultAiButlerSettings();
  expect(d.enabled).toBe(false);
  expect(d.serviceHours).toEqual({ mode: "ALWAYS", custom: [] });
  expect(d.capabilities.services && d.capabilities.availability && d.capabilities.own_bookings).toBe(true);
  expect(d.capabilities.own_entitlements).toBe(true);
  expect(d.capabilities.create_booking && d.capabilities.reschedule_booking && d.capabilities.cancel_booking).toBe(true);
  expect(d.capabilities.no_show_makeup || d.capabilities.late_arrival).toBe(false);
  expect(d.lateCancelPolicy).toBe("NOTIFY_MANAGER");
});

it("validates and normalises submitted settings", () => {
  const parsed = parseAiButlerSettings({ enabled: true, assistantName: "  小暖 ", styleNote: "", unknown: 1,
    capabilities: { create_booking: true, refund: true }, knowledge: { transport: " 捷運站旁 ", hack: "x" } });
  expect(parsed).toMatchObject({ enabled: true, assistantName: "小暖", styleNote: null, knowledge: { transport: "捷運站旁" } });
  expect(parsed.capabilities.create_booking).toBe(true);
  expect("refund" in parsed.capabilities).toBe(false);
  expect(() => parseAiButlerSettings({ assistantName: "x".repeat(21) })).toThrow("TEXT_TOO_LONG");
  expect(() => parseAiButlerSettings({ serviceHours: { mode: "CUSTOM", custom: [] } })).toThrow("CUSTOM_WINDOWS_REQUIRED");
  expect(() => parseAiButlerSettings({ serviceHours: { mode: "CUSTOM", custom: [{ weekday: 1, start: "09:00", end: "09:00" }] } })).toThrow("INVALID_WINDOW");
  expect(() => parseAiButlerSettings({ serviceHours: { mode: "NIGHT" } })).toThrow("INVALID_HOURS_MODE");
});

const hours = (serviceHours: AiButlerServiceHours, nowHHmm: string, weekday = 1, periods = [{ openTime: "10:00", closeTime: "21:00" }]) =>
  isAiButlerOnDuty({ settings: { enabled: true, serviceHours }, nowHHmm, today: { weekday, periods }, yesterday: { weekday: (weekday + 6) % 7 } });

it("follows business hours, after hours, closed days and the store switch", () => {
  expect(hours({ mode: "ALWAYS", custom: [] }, "03:00")).toBe(true);
  expect(hours({ mode: "BUSINESS_HOURS", custom: [] }, "10:00")).toBe(true);
  expect(hours({ mode: "BUSINESS_HOURS", custom: [] }, "21:00")).toBe(false);
  expect(hours({ mode: "AFTER_HOURS", custom: [] }, "23:30")).toBe(true);
  expect(hours({ mode: "AFTER_HOURS", custom: [] }, "12:00")).toBe(false);
  expect(hours({ mode: "AFTER_HOURS", custom: [] }, "12:00", 1, [])).toBe(true); // closed day
  expect(isAiButlerOnDuty({ settings: { enabled: false, serviceHours: { mode: "ALWAYS", custom: [] } }, nowHHmm: "12:00",
    today: { weekday: 1, periods: [] }, yesterday: { weekday: 0 } })).toBe(false);
});

it("supports custom windows that cross midnight", () => {
  const night: AiButlerServiceHours = { mode: "CUSTOM", custom: [{ weekday: 5, start: "21:00", end: "09:00" }] };
  expect(hours(night, "22:00", 5)).toBe(true);   // Friday night
  expect(hours(night, "08:59", 6)).toBe(true);   // Saturday morning tail
  expect(hours(night, "09:00", 6)).toBe(false);
  expect(hours(night, "20:59", 5)).toBe(false);
  expect(hours(night, "08:00", 5)).toBe(false);  // Friday morning is Thursday's tail, not configured
  expect(describeAiButlerHours(night)).toBe("週五 21:00–隔日 09:00");
});

it("keeps full-width Chinese punctuation unchanged", () => {
  expect(parseAiButlerSettings({ styleNote: "親切自然，先了解需求。" }).styleNote).toBe("親切自然，先了解需求。");
});

it("defaults the human handoff to manual resume and validates the idle minutes", () => {
  expect(defaultAiButlerSettings().humanHandoff).toEqual({ resume: "MANUAL", idleMinutes: 30 });
  expect(parseAiButlerSettings({ humanHandoff: { resume: "AUTO", idleMinutes: 15 } }).humanHandoff).toEqual({ resume: "AUTO", idleMinutes: 15 });
  expect(() => parseAiButlerSettings({ humanHandoff: { resume: "AUTO", idleMinutes: 2 } })).toThrow("INVALID_IDLE_MINUTES");
  expect(() => parseAiButlerSettings({ humanHandoff: { resume: "AUTO", idleMinutes: 1.5 } })).toThrow("INVALID_IDLE_MINUTES");
  // Stored form lives in the capabilities column.
  expect(parseAiButlerSettings({ capabilities: { human_handoff_resume: "AUTO", human_handoff_idle_minutes: 60 } }).humanHandoff).toEqual({ resume: "AUTO", idleMinutes: 60 });
});

it("a module offers only its own capabilities: unsupported ones are off for the turn, supported ones keep the store's choice", async () => {
  const { storeAiModuleOf, storeAiModuleSettings, STORE_AI_MODULE_CAPABILITIES, AI_BUTLER_CAPABILITIES } = await import("@/lib/ai-butler-settings");
  expect([storeAiModuleOf("steamfoot"), storeAiModuleOf("course"), storeAiModuleOf("beauty"), storeAiModuleOf("spa"), storeAiModuleOf(null)]).toEqual(["steamfoot", "course", "beauty", null, null]);
  const all = { ...defaultAiButlerSettings(), capabilities: Object.fromEntries(AI_BUTLER_CAPABILITIES.map((c) => [c.key, true])) as ReturnType<typeof defaultAiButlerSettings>["capabilities"] };
  const course = storeAiModuleSettings(all, "course");
  expect(Object.entries(course.capabilities).filter(([, on]) => on).map(([k]) => k).sort()).toEqual([...STORE_AI_MODULE_CAPABILITIES.course].sort());
  expect(storeAiModuleSettings({ ...all, capabilities: { ...all.capabilities, availability: false } }, "course").capabilities.availability).toBe(false);
  expect(storeAiModuleSettings(all, "steamfoot")).toEqual(all);
});
