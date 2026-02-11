import { Pool } from "pg";

const logDb = (message: string, meta?: Record<string, unknown>) => {
  const stamp = new Date().toISOString();
  if (meta) {
    console.log(`[${stamp}] DB ${message}`, meta);
  } else {
    console.log(`[${stamp}] DB ${message}`);
  }
};

export interface JobRow {
  id: string;
  transcript: string;
  transcript_hash: string;
  status: string;
  result_json: string | null;
  raw_llm_json: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

const connectionString = process.env.DATABASE_URL;

function isLocalHost(host: string | undefined | null) {
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function resolveSsl(host: string | undefined | null) {
  const mode = (process.env.PGSSLMODE ?? process.env.DATABASE_SSL ?? "").toLowerCase();
  if (["disable", "false", "0"].includes(mode)) {
    return undefined;
  }
  if (mode) {
    return { rejectUnauthorized: false };
  }
  if (host && !isLocalHost(host)) {
    return { rejectUnauthorized: false };
  }
  return undefined;
}

let parsedHost: string | null = null;
if (connectionString) {
  try {
    parsedHost = new URL(connectionString).hostname;
  } catch {
    parsedHost = null;
  }
}

const ssl = resolveSsl(parsedHost ?? process.env.PGHOST);

export const pool = new Pool(
  connectionString
    ? { connectionString, ssl }
    : {
        host: process.env.PGHOST,
        port: process.env.PGPORT ? Number(process.env.PGPORT) : undefined,
        user: process.env.PGUSER,
        password: process.env.PGPASSWORD,
        database: process.env.PGDATABASE,
        ssl,
      }
);
let initPromise: Promise<void> | null = null;

export function initDb(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      if (!connectionString && !process.env.PGHOST) {
        throw new Error("DATABASE_URL (or PGHOST/PGUSER/PGDATABASE) is required for Postgres.");
      }

      logDb("initializing schema");
      await pool.query(`
        CREATE TABLE IF NOT EXISTS jobs (
          id TEXT PRIMARY KEY,
          transcript TEXT NOT NULL,
          transcript_hash TEXT NOT NULL,
          status TEXT NOT NULL,
          result_json TEXT,
          raw_llm_json TEXT,
          error TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await pool.query("CREATE INDEX IF NOT EXISTS idx_jobs_hash ON jobs(transcript_hash);");
      logDb("schema ready");
    })();
  }
  return initPromise;
}

export async function createJob(params: {
  id: string;
  transcript: string;
  transcriptHash: string;
  status: string;
}): Promise<void> {
  await initDb();
  logDb("createJob", { id: params.id, status: params.status });
  await pool.query(
    `
      INSERT INTO jobs (id, transcript, transcript_hash, status, result_json, raw_llm_json, error)
      VALUES ($1, $2, $3, $4, NULL, NULL, NULL)
    `,
    [params.id, params.transcript, params.transcriptHash, params.status]
  );
}

export async function getJob(id: string): Promise<JobRow | undefined> {
  await initDb();
  logDb("getJob", { id });
  const result = await pool.query<JobRow>("SELECT * FROM jobs WHERE id = $1", [id]);
  return result.rows[0];
}

export async function findLatestJobByHash(hash: string): Promise<JobRow | undefined> {
  await initDb();
  logDb("findLatestJobByHash", { hash });
  const result = await pool.query<JobRow>(
    "SELECT * FROM jobs WHERE transcript_hash = $1 ORDER BY created_at DESC LIMIT 1",
    [hash]
  );
  return result.rows[0];
}

export async function setJobStatus(id: string, status: string): Promise<void> {
  await initDb();
  logDb("setJobStatus", { id, status });
  await pool.query("UPDATE jobs SET status = $1, updated_at = NOW() WHERE id = $2", [status, id]);
}

export async function setJobResult(params: {
  id: string;
  status: string;
  resultJson: string;
  rawLlmJson: string;
}): Promise<void> {
  await initDb();
  logDb("setJobResult", { id: params.id, status: params.status });
  await pool.query(
    "UPDATE jobs SET status = $1, result_json = $2, raw_llm_json = $3, error = NULL, updated_at = NOW() WHERE id = $4",
    [params.status, params.resultJson, params.rawLlmJson, params.id]
  );
}

export async function setJobError(id: string, status: string, message: string): Promise<void> {
  await initDb();
  logDb("setJobError", { id, status });
  await pool.query("UPDATE jobs SET status = $1, error = $2, updated_at = NOW() WHERE id = $3", [
    status,
    message,
    id,
  ]);
}
