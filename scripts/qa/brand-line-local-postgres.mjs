// Disposable local PostgreSQL: Unix socket only, no published port or network.
import { execFileSync } from "node:child_process";
import { mkdtempSync, chmodSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";
async function installBrandSchema(admin, database) {
  // Roles are cluster-wide. The rollback probe opens a second database in the same run.
  const runtime = database === "postgres" ? "brand_line_runtime" : database + "_runtime";
  await admin.query(
    readFileSync(
      "prisma/migrations/20261127140000_brand_ai_reply_log/migration.sql",
      "utf8",
    ),
  );
  if (database === "postgres") await admin.query(
    "CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;",
  );
  await admin.query(
    readFileSync(
      "prisma/migrations/20261128060000_brand_ai_conversation/migration.sql",
      "utf8",
    ),
  );
  await admin.query(readFileSync("prisma/migrations/20261128073000_brand_ai_p0_diagnostics/migration.sql", "utf8"));
  await admin.query(readFileSync("prisma/migrations/20261129130000_brand_ai_control/migration.sql", "utf8"));
  await admin.query(`CREATE ROLE ${runtime} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    GRANT USAGE ON SCHEMA public TO ${runtime};
    ALTER DATABASE "${database}" SET timezone='Asia/Taipei'`);
  await admin.query(
    readFileSync(
      "scripts/sql/brand-line-ai/preview-runtime.proposed.sql",
      "utf8",
    ).replaceAll("steamfoot_ai_preview_20261125", runtime),
  );
  await admin.query(
    `GRANT SELECT,INSERT,UPDATE,DELETE ON "BrandAiConversation" TO ${runtime}; CREATE POLICY brand_memory_runtime ON "BrandAiConversation" TO ${runtime} USING(true) WITH CHECK(true);` +
      ` GRANT SELECT ON "BrandAiControl" TO ${runtime}; CREATE POLICY brand_control_runtime_read ON "BrandAiControl" FOR SELECT TO ${runtime} USING(true);`,
  );
  return runtime;
}

// Native QA already provisions the three NOLOGIN roles and destroys the whole cluster.
// Use only its verified Unix socket, a fresh database and the same restricted runtime grants.
async function ownedBrandDatabase(socket) {
  if (!socket || !socket.startsWith("/") || socket !== join(process.cwd(), "..", "socket"))
    throw Error("Expected the isolated QA socket");
  const client = database => new pg.Client({ host: socket, port: 5432, user: "postgres", database });
  const root = client("postgres");
  const database = "brand_ai_" + randomUUID().replaceAll("-", "");
  await root.connect();
  try {
    const { rows } = await root.query("SELECT current_setting('data_directory') AS dir, current_setting('listen_addresses') AS listeners");
    if (rows[0]?.dir !== join(socket, "..", "pg") || rows[0]?.listeners !== "")
      throw Error("Expected private QA cluster");
    await root.query(`CREATE DATABASE "${database}"`);
  } finally {
    await root.end();
  }
  const admin = client(database);
  await admin.connect();
  try {
    const runtime = await installBrandSchema(admin, database);
    return {
      admin,
      url: `postgresql://${runtime}@localhost/${database}?host=${encodeURIComponent(socket)}&connection_limit=1`,
      close: async () => { await admin.end(); },
    };
  } catch (error) {
    await admin.end();
    throw error;
  }
}

export async function brandLineLocalPostgres() {
  if (process.env.QA_OWNED_PG_SOCKET) return ownedBrandDatabase(process.env.QA_OWNED_PG_SOCKET);
  const name = `brand-line-${randomUUID()}`,
    dir = mkdtempSync(join(tmpdir(), "brand-line-"));
  chmodSync(dir, 0o777);
  const docker = (args) =>
    execFileSync("docker", args, { stdio: ["ignore", "pipe", "pipe"] });
  let started = false,
    admin;
  const close = async () => {
    if (admin) await admin.end();
    if (started) docker(["rm", "-f", name]);
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    docker(["image", "inspect", "postgres:17.6-alpine"]);
    docker([
      "run",
      "-d",
      "--pull=never",
      "--name",
      name,
      "--network",
      "none",
      "--user",
      "postgres",
      "--tmpfs",
      "/var/lib/postgresql/data:rw,uid=70,gid=70,mode=0700",
      "--mount",
      `type=bind,source=${dir},target=/qa`,
      "--entrypoint",
      "sh",
      "postgres:17.6-alpine",
      "-c",
      "initdb -D /var/lib/postgresql/data -A trust >/dev/null && exec postgres -D /var/lib/postgresql/data -c listen_addresses= -c unix_socket_directories=/qa",
    ]);
    started = true;
    for (let i = 0; ; i++) {
      try {
        docker(["exec", name, "pg_isready", "-h", "/qa", "-U", "postgres"]);
        break;
      } catch (error) {
        if (i > 100) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    admin = new pg.Client({
      host: dir,
      user: "postgres",
      database: "postgres",
    });
    await admin.connect();
    await installBrandSchema(admin, "postgres");
    return {
      admin,
      url: `postgresql://brand_line_runtime@localhost/postgres?host=${encodeURIComponent(dir)}&connection_limit=1`,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
