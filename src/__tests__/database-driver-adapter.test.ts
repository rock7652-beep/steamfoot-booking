import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { driverAdapterPoolConfig, prismaConnection, rawParameterTypes } from "@/lib/database-driver-adapter";

const POOLER = "postgresql://reader.ref:p%40ss@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=1&pool_timeout=10&connect_timeout=10";
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("DATABASE_DRIVER_ADAPTER", () => {
  it.each([undefined, "", "0", "true"])("stays on the built-in engine unless it is exactly 1 (%s)", value => {
    vi.stubEnv("DATABASE_DRIVER_ADAPTER", value);
    expect(prismaConnection(POOLER)).toEqual({ datasources: { db: { url: POOLER } } });
  });
  it("uses the adapter for the Supabase pooler when on", () => {
    vi.stubEnv("DATABASE_DRIVER_ADAPTER", "1");
    const options = prismaConnection(POOLER);
    expect(options.adapter?.adapterName).toBe("@prisma/adapter-pg");
    expect(options.datasources).toBeUndefined();
  });
  it("falls back to the built-in engine, without logging the URL, when the URL is not supported", () => {
    vi.stubEnv("DATABASE_DRIVER_ADAPTER", "1");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const url = "postgresql://reader:secret@db.example.com:5432/postgres";
    expect(prismaConnection(url)).toEqual({ datasources: { db: { url } } });
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/secret|example\.com/);
  });
});

it("keeps the pool limits and verifies the Supabase certificate", () => {
  expect(driverAdapterPoolConfig(POOLER)).toMatchObject({
    host: "aws-0-ap-northeast-1.pooler.supabase.com", port: 6543, user: "reader.ref", password: "p@ss", database: "postgres",
    max: 1, connectionTimeoutMillis: 10_000, ssl: { rejectUnauthorized: true, ca: expect.stringContaining("BEGIN CERTIFICATE") },
  });
});
it.each([
  ["another schema", "postgresql://u:p@127.0.0.1:5432/x?schema=qa"],
  ["a socket host", "postgresql://u:p@localhost/x?host=/tmp"],
  ["session options", "postgresql://u:p@127.0.0.1/x?options=-csearch_path%3Dqa"],
  ["unencrypted Supabase", "postgresql://u:p@a.pooler.supabase.com:6543/postgres?sslmode=disable"],
  ["a look-alike host", "postgresql://u:p@supabase.com.example.net/postgres"],
  ["an invalid limit", "postgresql://u:p@127.0.0.1/x?connection_limit=0"],
  ["an empty URL", ""],
])("does not support %s", (_name, url) => expect(driverAdapterPoolConfig(url)).toBeNull());

it("declares types for raw SQL values only", () => {
  const args = [1, "x", null, ["a"], 2], argTypes = [
    { scalarType: "bigint", arity: "scalar" }, { scalarType: "string", dbType: "UUID", arity: "scalar" },
    { scalarType: "int", arity: "scalar" }, { scalarType: "string", arity: "list" }, { scalarType: "unknown", arity: "scalar" }];
  expect(rawParameterTypes({ args, argTypes })).toEqual([20, 0, 0, 1009, 0]);
  expect(rawParameterTypes({ args: ["x"], argTypes: [argTypes[1]] })).toBeNull();
});
