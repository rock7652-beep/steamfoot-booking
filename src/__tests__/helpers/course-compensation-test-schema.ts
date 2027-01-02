import {readFileSync} from "node:fs";

// The production settings table is SQL-managed, not in the generated Course
// Prisma schema. Isolated fixtures use synthetic staff/store identities, so
// keep the actual column/check definition but omit only those two foreign keys.
export function courseCompensationTestSchema(){
  const migration=readFileSync("prisma/migrations/20260929042028_music_teacher_compensation_inheritance/migration.sql","utf8");
  const ddl=migration.match(/CREATE TABLE "CourseTeacherCompensationSetting" \([\s\S]*?\n\);/)?.[0];
  if(!ddl)throw new Error("Missing teacher compensation test schema");
  return ddl.replace(' REFERENCES "Store"(id)','').replace(/^\s*FOREIGN KEY \("staffId","storeId"\) REFERENCES "Staff"\(id,"storeId"\),\n/m,'');
}
