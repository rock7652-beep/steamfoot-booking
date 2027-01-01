import "server-only";
import { Pool, type PoolClient, type PoolConfig, type QueryConfig, type QueryResult } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { beautyProductionCaPath, verifyBeautyProductionCa } from "../../scripts/beauty-production-ca.mjs";
import { readFileSync } from "node:fs";

/**
 * Optional connection through node-postgres (DATABASE_DRIVER_ADAPTER=1). Off by default.
 *
 * With `pgbouncer=true` Prisma's own engine wraps every query in BEGIN / DEALLOCATE ALL / COMMIT: about 5 round trips.
 * Removing that flag breaks on the transaction pooler ("prepared statement does not exist"). node-postgres sends
 * unnamed statements in one round trip, which the pooler supports.
 *
 * What this file keeps equal to the built-in engine: parameter and catalog types of raw SQL, the pool timeout message that the
 * operations center recognises, and re-checking a connection that was idle (functions are frozen between requests).
 */
export const databaseDriverAdapterEnabled = (env: Readonly<Record<string, string | undefined>> = process.env) =>
  env.DATABASE_DRIVER_ADAPTER === "1";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const SUPABASE = /(^|\.)supabase\.(com|co)$/i;
const TLS_MODES = new Set([null, "prefer", "require", "verify-ca", "verify-full"]);
/** Only parameters whose meaning is carried over below (or that exist only for the built-in engine). */
const KNOWN = new Set(["schema", "sslmode", "sslaccept", "sslcert", "pgbouncer", "connection_limit", "pool_timeout",
  "connect_timeout", "statement_cache_size", "application_name"]);

/** null: this URL needs something the adapter cannot reproduce, so the built-in engine must be used. */
export function driverAdapterPoolConfig(value: string): PoolConfig | null {
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  const q = (key: string) => url.searchParams.get(key);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || [...url.searchParams.keys()].some(key => !KNOWN.has(key))) return null;
  // Raw SQL follows search_path, which a transaction pooler cannot keep per client.
  if (q("schema") !== null && q("schema") !== "public") return null;
  const loopback = LOOPBACK.has(url.hostname), supabase = SUPABASE.test(url.hostname);
  if (!loopback && !(supabase && TLS_MODES.has(q("sslmode")))) return null;
  if (loopback && q("sslmode") !== null && q("sslmode") !== "disable" && q("sslmode") !== "prefer") return null;
  const max = Number(q("connection_limit") ?? 5), seconds = Number(q("pool_timeout") ?? 10);
  if (!Number.isInteger(max) || max < 1 || !(seconds > 0)) return null;
  let ssl: PoolConfig["ssl"] = false;
  if (supabase) {
    verifyBeautyProductionCa();
    ssl = { ca: readFileSync(beautyProductionCaPath(), "utf8"), rejectUnauthorized: true };
  }
  return {
    host: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port || 5432), database: decodeURIComponent(url.pathname.slice(1)),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), ssl, max, keepAlive: true,
    connectionTimeoutMillis: seconds * 1000,
    // The library closes idle connections after 10 s by default; reconnecting costs several round trips.
    idleTimeoutMillis: 300_000,
    ...(q("application_name") ? { application_name: q("application_name")! } : {}),
  };
}

type ArgType = { scalarType: string; dbType?: string; arity: string };
type SqlQuery = { sql: string; args: unknown[]; argTypes: ArgType[] };
/** [scalar, list] type ids. Same types the built-in engine declares for raw SQL values; anything else stays undeclared. */
const OIDS: Record<string, readonly [number, number]> = {
  int: [23, 1007], bigint: [20, 1016], string: [25, 1009], boolean: [16, 1000], decimal: [1700, 0],
  datetime: [1184, 1185], json: [3802, 3807], bytes: [17, 1001], uuid: [2950, 2951],
};
/**
 * Model queries name the column type (dbType) and need no declaration. Raw SQL values have none, and PostgreSQL then
 * rejects e.g. jsonb_build_object('n', $1) with "could not determine data type of parameter".
 */
export function rawParameterTypes(query: Pick<SqlQuery, "args" | "argTypes">): number[] | null {
  const ids = query.argTypes.map((type, i) => type.dbType || query.args[i] === null ? 0
    : OIDS[type.scalarType]?.[type.arity === "list" ? 1 : 0] ?? 0);
  return ids.some(id => id) ? ids : null;
}

/** Catalog types the adapter rejects ("char", name, name[]): the built-in engine reads them as text. */
const CATALOG_TEXT: Record<number, number> = { 18: 25, 19: 25, 1003: 1009 };

// The adapter calls query() synchronously, so the declared types are handed over within the same tick.
let handover: number[] | null = null;
type QueryFunction = (...args: unknown[]) => unknown;
/** Wraps a pool's or client's query(): declares raw parameter types and reads catalog names as text. */
function compatible(query: QueryFunction): QueryFunction {
  return (config, ...rest) => {
    const ids = handover ?? [];
    handover = null;
    const types = (config as QueryConfig | null)?.types;
    // Only the adapter's own queries carry result parsers. An array means the pool already prepared this query.
    if (typeof config !== "object" || !types || Array.isArray(types)) return query(config, ...rest);
    const getTypeParser = (oid: number, format: never) => types.getTypeParser(CATALOG_TEXT[oid] ?? oid, format);
    // node-postgres reads parameter types from the array part and result parsers from getTypeParser.
    const result = query({ ...config, types: Object.assign(ids, { getTypeParser }) }, ...rest);
    if (!(result instanceof Promise)) return result;
    return result.then((value: QueryResult) => {
      for (const field of value.fields ?? []) field.dataTypeID = CATALOG_TEXT[field.dataTypeID] ?? field.dataTypeID;
      return value;
    });
  };
}
function declareRawTypes<T extends object>(target: T): T {
  for (const method of ["queryRaw", "executeRaw"] as const) {
    const original = (Reflect.get(target, method) as (query: SqlQuery) => Promise<unknown>).bind(target);
    Reflect.set(target, method, (query: SqlQuery) => {
      handover = rawParameterTypes(query);
      try { return original(query); } finally { handover = null; }
    });
  }
  return target;
}

const IDLE_CHECK_MS = 15_000, IDLE_CHECK_TIMEOUT_MS = 3_000;
type Acquired = (error: Error | undefined, client?: PoolClient, release?: (error?: Error | boolean) => void) => void;

export class DriverAdapterPool extends Pool {
  private readonly lastUsed = new WeakMap<PoolClient, number>();
  constructor(private readonly config: PoolConfig, private readonly idleCheckMs = IDLE_CHECK_MS) {
    super(config);
    // pool.query() acquires asynchronously, so the types must be attached before it waits.
    this.query = compatible(super.query.bind(this) as QueryFunction) as typeof this.query;
    this.on("error", () => { /* an idle connection was closed by the server; the pool already dropped it */ });
    this.on("release", (_error, client) => { this.lastUsed.set(client, Date.now()); });
  }
  override connect(): Promise<PoolClient>;
  override connect(callback: Acquired): void;
  override connect(callback?: Acquired): Promise<PoolClient> | void {
    const acquired = this.acquire();
    if (!callback) return acquired;
    acquired.then(client => callback(undefined, client, client.release), error => callback(error as Error));
  }
  private async acquire(): Promise<PoolClient> {
    for (;;) {
      const client = await super.connect().catch((error: Error) => {
        // Same wording as the built-in engine: the operations center classifies it as POOL_WAIT.
        if (error.message === "timeout exceeded when trying to connect") throw new Error(
          `Timed out fetching a new connection from the connection pool. (Current connection pool timeout: ${
            Number(this.config.connectionTimeoutMillis) / 1000}, connection limit: ${this.config.max})`);
        throw error;
      });
      const used = this.lastUsed.get(client);
      if (used !== undefined) {
        if (Date.now() - used < this.idleCheckMs || await this.alive(client)) return client;
        client.release(true);
        continue;
      }
      try {
        // The adapter drops the offset of timestamptz values, so any session time zone but UTC would shift times.
        const { rows } = await client.query<{ TimeZone: string }>("SHOW TimeZone");
        if (!["UTC", "Etc/UTC", "GMT"].includes(rows[0]?.TimeZone)) throw new Error("資料庫連線時區必須為 UTC");
      } catch (error) { client.release(true); throw error; }
      client.query = compatible(client.query.bind(client) as QueryFunction) as typeof client.query;
      this.lastUsed.set(client, Date.now());
      return client;
    }
  }
  private async alive(client: PoolClient) {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([client.query("SELECT 1"), new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("idle check")), IDLE_CHECK_TIMEOUT_MS);
      })]);
      return true;
    } catch { return false; } finally { clearTimeout(timer); }
  }
}
class TypedPrismaPg extends PrismaPg {
  override async connect() {
    const adapter = declareRawTypes(await super.connect());
    const start = adapter.startTransaction.bind(adapter);
    adapter.startTransaction = async level => declareRawTypes(await start(level));
    return adapter;
  }
}
export function createDriverAdapter(config: PoolConfig) {
  return new TypedPrismaPg(new DriverAdapterPool(config), { disposeExternalPool: true });
}

/** Connection part of the PrismaClient options, shared by every runtime client. */
export function prismaConnection(url: string): { datasources?: { db: { url: string } }; adapter?: PrismaPg } {
  if (databaseDriverAdapterEnabled()) {
    const config = driverAdapterPoolConfig(url);
    if (config) return { adapter: createDriverAdapter(config) };
    // Never log the URL. The built-in engine keeps the site working.
    if (url) console.warn("[db] DATABASE_DRIVER_ADAPTER is on but this database URL is not supported; using the built-in engine");
  }
  return { datasources: { db: { url } } };
}
