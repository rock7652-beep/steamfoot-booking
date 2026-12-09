import {readFileSync} from 'node:fs';
import {join} from 'node:path';
// Same table extraction used by course-mixed-enrollment-local-seed; no copied DDL.
export function migrationTable(sql,table){
  if(!/^[A-Za-z][A-Za-z0-9]*$/.test(table))throw Error('Invalid migration table');
  const ddl=sql.match(new RegExp(`CREATE TABLE (?:public\\.)?"${table}" \\([\\s\\S]*?\\n\\);`))?.[0];
  if(!ddl)throw Error('Required migration table missing');
  return ddl.replace('CREATE TABLE','CREATE TABLE IF NOT EXISTS');
}
export async function initializeSchema(client,source,dataDirectory,generate){
  const {rows}=await client.query("SELECT current_setting('data_directory') AS directory");
  if(rows[0]?.directory!==dataDirectory||!/^\/tmp\/steamfoot-qa-\d+\/run-[A-Za-z0-9]+\/pg$/.test(dataDirectory))throw Error('Unowned schema target');
  for(const schema of ['prisma','course-prisma','beauty-prisma']){
    const ddl=await generate(join(schema,'schema.prisma'));
    // Prisma schema diff emits ordinary statements, not PL/pgSQL bodies.
    for(const statement of ddl.split(';').map(s=>s.trim()).filter(Boolean))await client.query(statement);
  }
  return initializeNativeTables(client,source);
}
export async function initializeNativeTables(client,source){
  const tables=[
    ['prisma/migrations/20261007002000_verified_audit_actor/migration.sql',['OperationAuditOutbox']],
    ['supabase/migrations/20261018020054_sports_cancellation_ledger_and_schedule_rules.sql',['SportsStagingSessionRule']],
    ['scripts/music-production-expand.sql',['CourseMusicTuition','CourseMusicReceipt','CourseMusicLessonAssignment']],
    ['prisma/migrations/20260929042028_music_teacher_compensation_inheritance/migration.sql',['CourseTeacherCompensationSetting']],
  ];
  for(const [file,names]of tables){const sql=readFileSync(join(source,file),'utf8');for(const name of names)await client.query(migrationTable(sql,name));}
  await client.query('CREATE TABLE IF NOT EXISTS "SportsPreviewScheduleSeries" (LIKE "CourseScheduleSeries" INCLUDING ALL)');
  for(const role of ['anon','authenticated','service_role'])await client.query(`DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='${role}') THEN CREATE ROLE ${role} NOLOGIN; END IF; END $$`);
  for(const [table,file] of [['CourseCoachNotification','supabase/migrations/20261002093141_course_coach_notifications.sql'],['DigitalManagerNotice','scripts/sql/digital-manager-notice-candidate.sql']]){
    const {rows}=await client.query('SELECT to_regclass($1) IS NOT NULL AS present',[`public."${table}"`]);
    if(!rows[0]?.present)await client.query(readFileSync(join(source,file),'utf8'));
  }
  await client.query('ALTER TABLE "DigitalManagerNotice" ADD COLUMN IF NOT EXISTS "publishedAt" timestamptz DEFAULT now(), ADD COLUMN IF NOT EXISTS "readAt" timestamptz, ADD COLUMN IF NOT EXISTS "readById" text, ADD COLUMN IF NOT EXISTS "readByName" text');
  const names=tables.flatMap(([,names])=>names);
  for(const name of names){const result=await client.query('SELECT to_regclass($1) IS NOT NULL AS present',[`public."${name}"`]);if(!result.rows[0]?.present)throw Error('Incomplete native schema');}
  return names.length;
}
