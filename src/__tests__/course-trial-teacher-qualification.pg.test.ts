import { execFileSync } from "node:child_process";
import { expect, it, vi } from "vitest";
import { PrismaClient } from "../../generated/course-client";
import { qualifiedCourseChargeSettings } from "@/lib/course-charge-settings";
import { assertCourseResources } from "@/server/services/course-resources";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/sports-staging", () => ({ sportsStagingEnabled: async () => true }));

const databaseUrl = process.env.COURSE_TRIAL_TEACHER_PG_URL;

it.skipIf(!databaseUrl)("checks the current trial fee inside the single-connection reschedule transaction", async () => {
  const url = new URL(databaseUrl!);
  const schema = `trial_teacher_${process.pid}_${Date.now()}`;
  url.searchParams.set("schema", schema);
  url.searchParams.set("connection_limit", "1");
  url.searchParams.set("pool_timeout", "3");
  const db = new PrismaClient({ datasourceUrl: url.toString() });
  let schemaCreated = false;
  try {
    await db.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    schemaCreated = true;
    const ddl = execFileSync("node_modules/.bin/prisma", [
      "migrate", "diff", "--from-empty", "--to-schema-datamodel", "course-prisma/schema.prisma", "--script",
    ], { encoding: "utf8" });
    for (const statement of ddl.split(";").map(part => part.trim()).filter(Boolean)) {
      await db.$executeRawUnsafe(statement);
    }
    await db.$executeRaw`CREATE TABLE "Staff" (id text PRIMARY KEY, "storeId" text NOT NULL,
      status text NOT NULL, "courseCoachEnabled" boolean NOT NULL,
      "courseQualificationsConfirmed" boolean NOT NULL, "courseQualifiedTemplateIds" text[] NOT NULL)`;
    const room = await db.courseRoom.create({ data: { name: "Room", storeId: "store" } });
    const template = await db.courseTemplate.create({ data: {
      name: "Piano", storeId: "store", durationMinutes: 50, pointCost: 1, capacity: 1,
    } });
    await db.$executeRaw`INSERT INTO "Staff" VALUES ('replacement', 'store', 'ACTIVE', true, true, ARRAY[${template.id}])`;

    const settings = {
      kind: "single" as const, durationMinutes: 50, trialPrice: 700, trialDuration: null, providerIds: ["original"],
    };
    const plan = await db.coursePointPlan.create({ data: {
      name: "Trial", storeId: "store", points: 1, price: 800, validDays: 1, chargeSettings: settings,
    } });
    const input = { templateId: template.id, roomId: room.id, coachId: "replacement", capacity: 1 };
    const previous = {
      templateId: template.id, coachId: "original",
      chargeSnapshot: { planId: plan.id, name: plan.name, price: plan.price, isTrial: true, trialPrice: 700, settings },
    };
    const validate = () => db.$transaction(tx => assertCourseResources(tx, "store", input, previous));

    await expect(validate()).rejects.toThrow("此收費方式未開放所選授課人員");
    await db.coursePointPlan.update({ where: { id: plan.id }, data: { chargeSettings: qualifiedCourseChargeSettings(settings) } });
    await expect(validate()).resolves.toBeUndefined();
    await db.$executeRaw`UPDATE "Staff" SET "courseQualifiedTemplateIds"=ARRAY[]::text[] WHERE id='replacement'`;
    await expect(validate()).rejects.toThrow("授課資格");
  } finally {
    try {
      if (schemaCreated) await db.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await db.$disconnect();
    }
  }
}, 60_000);
