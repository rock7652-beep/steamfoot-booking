import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
it("backfills existing stores and defaults new stores to 30 without sharing their settings", async () => {
  const db = new PGlite();
  try {
    await db.exec('CREATE TABLE "ShopConfig" ("storeId" text PRIMARY KEY); INSERT INTO "ShopConfig" VALUES (\'old-a\'),(\'old-b\');');
    await db.exec(readFileSync("prisma/migrations/20261129090000_steam_store_booking_cutoff/migration.sql","utf8"));
    await db.exec('INSERT INTO "ShopConfig" ("storeId") VALUES (\'new\'); UPDATE "ShopConfig" SET "customerBookingLeadMinutes"=60 WHERE "storeId"=\'old-a\';');
    expect((await db.query('SELECT * FROM "ShopConfig" ORDER BY "storeId"')).rows).toEqual([
      {storeId:"new",customerBookingLeadMinutes:30},{storeId:"old-a",customerBookingLeadMinutes:60},{storeId:"old-b",customerBookingLeadMinutes:30},
    ]);
    await expect(db.exec('UPDATE "ShopConfig" SET "customerBookingLeadMinutes"=-1')).rejects.toThrow();
  } finally {await db.close();}
},15000);
