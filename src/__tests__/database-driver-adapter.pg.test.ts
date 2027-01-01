// DATABASE_DRIVER_ADAPTER=1 must behave like the built-in engine on real PostgreSQL, in fewer round trips.
// Needs DRIVER_ADAPTER_PG_URL (loopback or the acceptance runner's owned socket, may create databases); a database is
// created and dropped by this file.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import net from "node:net";
vi.mock("server-only", () => ({}));
import { Client } from "pg";
import { Prisma, PrismaClient } from "@prisma/client";
import { createDriverAdapter, driverAdapterPoolConfig, DriverAdapterPool } from "@/lib/database-driver-adapter";
import { deleteUnusedCourseItems } from "@/server/services/course-delete";
import { calendarIncident } from "@/lib/calendar-incident";
import { startLatencyProxy } from "./helpers/latency-proxy";
import { isOwnedTestSocket } from "./helpers/owned-test-socket.mjs";

const adminUrl = process.env.DRIVER_ADAPTER_PG_URL;
const database = `driver_adapter_${randomUUID().slice(0, 8)}_test`;
const pg = describe.skipIf(!adminUrl);
/** The adapter takes a TCP address only; the relay also reaches the runner's private socket. */
let relay: Awaited<ReturnType<typeof startLatencyProxy>>;
const withQuery = (params: Record<string, string>, port = relay.port) => {
  const url = new URL(adminUrl!);
  url.hostname = "127.0.0.1"; url.port = String(port); url.pathname = `/${database}`;
  url.search = new URLSearchParams(params).toString();
  return url.toString();
};
const admin = async (sql: string) => {
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try { await client.query(sql); } finally { await client.end(); }
};
const LIMITS = { connection_limit: "1", pool_timeout: "1" };
const builtIn = (port?: number) => new PrismaClient({ datasourceUrl: withQuery({ ...LIMITS, pgbouncer: "true" }, port) });
const adapted = (port?: number) => new PrismaClient({ adapter: createDriverAdapter(driverAdapterPoolConfig(withQuery(LIMITS, port))!) });
const at = new Date("2026-12-31T16:30:00.123Z");

pg("driver adapter on PostgreSQL", () => {
  let before: PrismaClient, after: PrismaClient;
  beforeAll(async () => {
    const url = new URL(adminUrl!), socket = url.searchParams.get("host");
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Only a disposable loopback PostgreSQL is permitted");
    if (socket && !isOwnedTestSocket(socket, process.env.QA_OWNED_PG_SOCKET)) throw new Error("Only the owned disposable socket is permitted");
    const port = Number(url.port || 5432);
    relay = await startLatencyProxy(socket ? { path: `${socket}/.s.PGSQL.${port}` } : { host: url.hostname, port }, () => 0);
    await admin(`CREATE DATABASE "${database}"`);
    const ddl = new Client({ connectionString: withQuery({}) });
    await ddl.connect();
    try {
      await ddl.query(execFileSync("node_modules/.bin/prisma", ["migrate", "diff", "--from-empty", "--to-schema-datamodel", "prisma", "--script"],
        { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }));
    } finally { await ddl.end(); }
    before = builtIn(); after = adapted();
  }, 60_000);
  afterAll(async () => {
    await Promise.all([before?.$disconnect(), after?.$disconnect()]);
    await relay?.close();
    await admin(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
  });

  const plain = (rows: unknown) => JSON.stringify(rows, (_key, value) => typeof value === "bigint" ? `${value}n` : value);
  const outcome = (client: PrismaClient, sql: Prisma.Sql) => client.$queryRaw(sql).then(plain, (error: { code?: string; meta?: { code?: string } }) =>
    `error ${error.code} ${error.meta?.code}`);
  const values: Array<[string, unknown]> = [["integer", 7], ["large", 3_000_000_000], ["bigint", BigInt(5)], ["decimal", 1.5], ["Decimal", new Prisma.Decimal("1.25")],
    ["boolean", true], ["text", "中文"], ["date", at], ["json", { a: [1, null] }], ["bytes", Buffer.from([0, 255])], ["text list", ["a", "b,c"]],
    ["integer list", [1, 2]], ["null", null]];
  it.each(values)("raw SQL gives a %s value the same type and result", async (_name, value) => {
    for (const sql of [Prisma.sql`SELECT pg_typeof(${value})::text AS t`, Prisma.sql`SELECT ${value} AS v`, Prisma.sql`SELECT jsonb_build_object('v',${value}) AS v`]) {
      expect(await outcome(after, sql)).toBe(await outcome(before, sql));
    }
  });
  it.each([
    ["timestamps", Prisma.sql`SELECT '2026-12-31 16:30:00.123'::timestamp a,'2027-01-01 00:30:00.123+08'::timestamptz b,'2027-01-01'::date c`],
    ["numbers", Prisma.sql`SELECT count(*) a,sum(1::int) b,1.50::numeric c,0.1::float8 d,9007199254740993::int8 e`],
    ["lists and json", Prisma.sql`SELECT array['a',null] a,'{"a":1}'::jsonb b,'null'::jsonb c,true d,null::text e`],
    ["comparison in Taipei time", Prisma.sql`SELECT (${at}::timestamptz AT TIME ZONE 'Asia/Taipei')::date a,'2026-12-31 16:30:00.123'::timestamp=${at} b`],
    ["an empty list filter", Prisma.sql`SELECT 'a'=ANY(${[]}::text[]) AS v`],
    ["catalog names", Prisma.sql`SELECT current_user a,relname b,relkind c,(SELECT array_agg(attname ORDER BY attnum) FROM pg_attribute WHERE attrelid=c.oid AND attnum BETWEEN 1 AND 2) d FROM pg_class c WHERE relname='ErrorLog'`],
    ["SQL error", Prisma.sql`SELECT 1/0`],
    ["text compared with uuid", Prisma.sql`SELECT ${randomUUID()}='a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'::uuid AS v`],
  ] as Array<[string, Prisma.Sql]>)("reads %s alike", async (_name, sql) => {
    expect(await outcome(after, sql)).toBe(await outcome(before, sql));
  });

  it("writes, reads, rolls back and reports a duplicate like the built-in engine", async () => {
    const id = `driver-adapter-${randomUUID()}`;
    const data = { id, category: "UNKNOWN", message: "隔離測試", createdAt: at } as Prisma.ErrorLogUncheckedCreateInput;
    try {
      await after.errorLog.create({ data });
      expect(await after.errorLog.findUnique({ where: { id } })).toEqual(await before.errorLog.findUnique({ where: { id } }));
      expect((await after.errorLog.findUniqueOrThrow({ where: { id } })).createdAt).toEqual(at);
      await expect(after.errorLog.create({ data })).rejects.toMatchObject({ code: "P2002" });
      await expect(after.$transaction(async tx => { await tx.errorLog.delete({ where: { id } }); throw new Error("stop"); })).rejects.toThrow("stop");
      expect(await after.errorLog.count({ where: { id } })).toBe(1);
    } finally { await before.errorLog.deleteMany({ where: { id } }); }
  });

  it("the foreign key check before deleting course items can read the catalog", async () => {
    const schema = `driver_adapter_${randomUUID().slice(0, 8)}`;
    await expect(after.$transaction(async tx => {
      await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}",public`);
      await tx.$executeRawUnsafe(`CREATE TABLE "CourseRoom"(id text PRIMARY KEY,"storeId" text,name text)`);
      await tx.$executeRawUnsafe(`CREATE TABLE "RoomUse"("roomId" text REFERENCES "CourseRoom"(id))`);
      await tx.$executeRawUnsafe(`INSERT INTO "CourseRoom" VALUES ('r1','s1','A')`);
      await tx.$executeRawUnsafe(`INSERT INTO "RoomUse" VALUES ('r1')`);
      await deleteUnusedCourseItems(tx as never, { storeId: "s1", userId: "u1" }, "room", ["r1"]);
    })).rejects.toThrow("使用關聯");
  });

  it("a full pool reports POOL_WAIT to the operations center and recovers", async () => {
    let free!: () => void;
    const held = after.$transaction(async tx => { await tx.$queryRaw`SELECT 1`; await new Promise<void>(resolve => { free = resolve; }); }, { timeout: 10_000 });
    await vi.waitFor(() => expect(free).toBeTypeOf("function"));
    const error = await after.errorLog.count().then(() => null, (reason: Error) => reason);
    free(); await held;
    expect(calendarIncident(error?.message ?? "")).toBe("POOL_WAIT");
    expect(await after.$queryRaw`SELECT 1 AS n`).toEqual([{ n: 1 }]);
  });
  it("an expired transaction gives the connection back", async () => {
    await expect(after.$transaction(async tx => { await tx.$executeRaw`SELECT pg_sleep(0.4)`; await tx.$queryRaw`SELECT 1`; }, { timeout: 150 }))
      .rejects.toMatchObject({ code: "P2028" });
    expect(await after.$queryRaw`SELECT 1 AS n`).toEqual([{ n: 1 }]);
  });
  it("replaces an idle connection that the server closed", async () => {
    const pool = new DriverAdapterPool(driverAdapterPoolConfig(withQuery(LIMITS))!, 0);
    try {
      const { rows: [{ pid }] } = await pool.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      await before.$queryRaw`SELECT pg_terminate_backend(${pid}::int)`;
      const { rows: [next] } = await pool.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      expect(next.pid).not.toBe(pid);
    } finally { await pool.end(); }
  });
  it("refuses a session time zone other than UTC", async () => {
    const pool = new DriverAdapterPool({ ...driverAdapterPoolConfig(withQuery(LIMITS))!, options: "-c TimeZone=Asia/Taipei" });
    try { await expect(pool.query("SELECT 1")).rejects.toThrow("UTC"); } finally { await pool.end(); }
  });

  describe("round trips", () => {
    let server: net.Server, requests = 0;
    beforeAll(async () => {
      server = net.createServer(client => {
        const upstream = net.connect(relay.port, "127.0.0.1");
        for (const socket of [client, upstream]) { socket.setNoDelay(true); socket.on("error", () => undefined); }
        client.on("data", chunk => { requests++; upstream.write(chunk); });
        upstream.pipe(client);
        client.on("close", () => upstream.destroy()); upstream.on("close", () => client.destroy());
      });
      await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    });
    afterAll(() => { server?.close(); });
    beforeEach(() => { requests = 0; });
    const count = async (client: PrismaClient) => {
      const read = () => client.errorLog.findFirst({ where: { id: "none" } });
      try { await read(); await read(); requests = 0; for (let i = 0; i < 10; i++) await read(); return requests / 10; } finally { await client.$disconnect(); }
    };
    it("one per query instead of five", async () => {
      const port = (server.address() as net.AddressInfo).port;
      expect(await count(adapted(port))).toBe(1);
      expect(await count(builtIn(port))).toBeGreaterThanOrEqual(4);
    });
  });
});
