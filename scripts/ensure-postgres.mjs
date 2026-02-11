import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import { Client } from "pg";
import EmbeddedPostgres from "embedded-postgres";

const DEFAULTS = {
  host: "localhost",
  port: 5432,
  user: "postgres",
  password: "postgres",
  database: "insightboard",
};

function isLocalHost(host) {
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function parseConnection() {
  if (process.env.DATABASE_URL) {
    const url = new URL(process.env.DATABASE_URL);
    const host = url.hostname || DEFAULTS.host;
    const port = url.port ? Number(url.port) : DEFAULTS.port;
    const user = decodeURIComponent(url.username || DEFAULTS.user);
    const password = decodeURIComponent(url.password || DEFAULTS.password);
    const database = url.pathname ? url.pathname.replace(/^\//, "") : DEFAULTS.database;
    const connectionString = process.env.DATABASE_URL;

    return { host, port, user, password, database, connectionString, explicit: true };
  }

  const host = process.env.PGHOST ?? DEFAULTS.host;
  const port = process.env.PGPORT ? Number(process.env.PGPORT) : DEFAULTS.port;
  const user = process.env.PGUSER ?? DEFAULTS.user;
  const password = process.env.PGPASSWORD ?? DEFAULTS.password;
  const database = process.env.PGDATABASE ?? DEFAULTS.database;
  const connectionString = `postgres://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${database}`;

  return { host, port, user, password, database, connectionString, explicit: false };
}

async function tryConnect(connectionString) {
  const client = new Client({ connectionString });
  const timeout = new Promise((_, reject) =>
    setTimeout(() => reject(new Error("Connection timeout")), 1500)
  );

  try {
    await Promise.race([client.connect(), timeout]);
    await client.query("SELECT 1");
    await client.end();
    return true;
  } catch (error) {
    try {
      await client.end();
    } catch (_) {
      // ignore
    }
    return false;
  }
}

function upsertEnv(key, value) {
  const envPath = path.resolve(process.cwd(), ".env");
  let content = "";
  if (fs.existsSync(envPath)) {
    content = fs.readFileSync(envPath, "utf8");
  }

  const lines = content.split(/\r?\n/);
  const idx = lines.findIndex((line) => line.startsWith(`${key}=`));
  if (idx >= 0) {
    lines[idx] = `${key}=${value}`;
  } else {
    lines.push(`${key}=${value}`);
  }

  const normalized = lines.filter((line, index) => index < lines.length - 1 || line.trim() !== "");
  fs.writeFileSync(envPath, normalized.join("\n") + "\n");
}

async function ensurePostgres() {
  dotenv.config();
  if (["1", "true", "yes"].includes(String(process.env.SKIP_DB_BOOTSTRAP).toLowerCase())) {
    console.log("Skipping Postgres bootstrap (SKIP_DB_BOOTSTRAP=1).");
    return;
  }
  const { host, port, user, password, database, connectionString, explicit } = parseConnection();

  const connected = await tryConnect(connectionString);
  if (connected) {
    return;
  }

  if (explicit && !isLocalHost(host)) {
    console.error(
      `DATABASE_URL points to a non-local host (${host}) but the connection failed. Use the external Render URL or remove DATABASE_URL for local embedded Postgres.`
    );
    process.exit(1);
  }

  console.log("Postgres not available. Bootstrapping embedded Postgres...");

  const embedded = new EmbeddedPostgres({
    databaseDir: path.resolve(process.cwd(), "data", "embedded-postgres"),
    user,
    password,
    port,
    persistent: true,
    onLog: () => {},
  });

  await embedded.initialise();
  await embedded.start();

  try {
    await embedded.createDatabase(database);
  } catch (_) {
    // ignore if it already exists
  }

  if (!process.env.DATABASE_URL) {
    upsertEnv("DATABASE_URL", connectionString);
    console.log(`DATABASE_URL written to .env -> ${connectionString}`);
  }

  const ok = await tryConnect(connectionString);
  if (!ok) {
    console.error("Embedded Postgres started, but connection still failed.");
    process.exit(1);
  }
}

ensurePostgres().catch((error) => {
  console.error("Failed to provision Postgres:", error);
  process.exit(1);
});
