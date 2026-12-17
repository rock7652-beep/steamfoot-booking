import { z } from "zod";
import { authorizedStore, reply } from "@/server/services/shared-query-auth";
import { sharedMemberAccess } from "@/server/services/shared-member-access";
import { storeAiCustomerTools } from "@/server/services/store-ai-customer-tools";
import { storeAiCourseCustomerTools } from "@/server/services/store-ai-course-tools";
import { storeAiBeautyCustomerTools } from "@/server/services/store-ai-beauty-tools";

export const dynamic = "force-dynamic";

// Project only customer-facing fields. Never forward tool JSON, names, IDs or action cursors.
const booking = z.object({
  date: z.string(), time: z.string(), endTime: z.string().optional(),
  className: z.string().optional(), service: z.string().optional(), people: z.number().optional(),
});
const plan = z.object({
  plan: z.string(), expiryDate: z.string(), remaining: z.number(),
  unit: z.string(), available: z.number().optional(),
});
const names = {
  steamfoot: { bookings: "get_my_bookings", plans: "get_my_entitlements" },
  course: { bookings: "get_my_course_bookings", plans: "get_my_course_balance" },
  beauty: { bookings: "get_my_beauty_bookings", plans: "get_my_beauty_plans" },
};

export async function GET(request: Request) {
  const config = process.env.STEAMFOOT_MEMBER_QUERY_GRANTS;
  if (!config) return reply(404, { error: "NOT_ENABLED" });
  try {
    const storeId = authorizedStore(request, config);
    if (!storeId) return reply(401, { error: "UNAUTHORIZED" });
    const params = new URL(request.url).searchParams;
    const view = params.get("view");
    if (params.size !== 1 || (view !== "identity" && view !== "plans" && view !== "bookings"))
      return reply(400, { error: "INVALID_QUERY" });

    const denied = () => reply(403, { error: "MEMBER_QUERY_UNAVAILABLE" });
    const access = await sharedMemberAccess(storeId);
    if (!access) return denied();
    const { member, moduleId, settings, userId } = access;
    const result = { verified: true, module: moduleId };
    if (view === "identity") return reply(200, result);
    if (!settings.capabilities[view === "plans" ? "own_entitlements" : "own_bookings"]) return denied();
    const input = { storeId, settings, customer: { userId, customerId: member.customerId, name: "" } };
    const tools = moduleId === "course" ? storeAiCourseCustomerTools(input)
      : moduleId === "beauty" ? storeAiBeautyCustomerTools(input)
      : storeAiCustomerTools({ ...input, storeSlug: member.storeSlug, session: { turn: 0 } });
    const tool = tools.find(t => t.name === names[moduleId][view] && t.kind === "query");
    if (!tool) return denied();
    const data = JSON.parse((await tool.run({})).text);
    if (data.error) return denied();
    if (view === "bookings") {
      const rows = z.array(z.object({}).passthrough()).parse(data.bookings);
      const own = rows.filter(row => !("learner" in row || "person" in row));
      return reply(200, { ...result, bookings: own.map(row => booking.parse(row)),
        limited: !!data.more || rows.length >= 10 || own.length !== rows.length });
    }
    const rows = z.array(z.object({}).passthrough()).parse(moduleId === "course" ? data.cards : data.plans);
    const plans = rows.map(row => plan.parse({ ...row,
      remaining: moduleId === "steamfoot" ? row.remainingSessions : row.remaining,
      unit: moduleId === "course" ? row.unit : moduleId === "beauty" ? "次" : "堂",
    }));
    return reply(200, { ...result, plans, limited: !!data.morePlans || rows.length >= 10 });
  } catch {
    return reply(503, { error: "QUERY_UNAVAILABLE" });
  }
}
