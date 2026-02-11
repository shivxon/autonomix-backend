import "dotenv/config";
import crypto from "crypto";
import express from "express";
import cors from "cors";
import path from "path";
import { buildGraph, sanitizeDependencies } from "./graph.js";
import {
  createJob,
  findLatestJobByHash,
  getJob,
  initDb,
  setJobError,
  setJobResult,
  setJobStatus,
} from "./db.js";
import { generateTasks } from "./llm.js";
import { createQueueProcessor } from "./queue.js";

const app = express();

app.use(cors());
app.use(express.json({ limit: "2mb" }));

const publicDir = path.resolve(process.cwd(), "public");
app.use(express.static(publicDir));

const enqueue = createQueueProcessor(processJob);
const dbReady = initDb().catch((error) => {
  console.error("Database initialization failed:", error);
  throw error;
});

const logStep = (message: string, meta?: Record<string, unknown>) => {
  const stamp = new Date().toISOString();
  if (meta) {
    console.log(`[${stamp}] ${message}`, meta);
  } else {
    console.log(`[${stamp}] ${message}`);
  }
};

function hashTranscript(transcript: string): string {
  return crypto.createHash("sha256").update(transcript).digest("hex");
}

function assertTranscript(input: unknown): string {
  if (typeof input !== "string") {
    throw new Error("Transcript must be a string.");
  }
  const trimmed = input.trim();
  if (trimmed.length < 10) {
    throw new Error("Transcript is too short to process.");
  }
  return trimmed;
}

async function processJob(jobId: string) {
  await dbReady;
  const job = await getJob(jobId);
  if (!job) return;

  logStep("ASYNC process started", { jobId });
  await setJobStatus(jobId, "processing");

  try {
    logStep("ASYNC LLM generation started", { jobId });
    const { tasks, raw } = await generateTasks(job.transcript);
    logStep("ASYNC LLM generation completed", { jobId, tasks: tasks.length });
    const { tasks: sanitized, removedCount } = sanitizeDependencies(tasks);
    logStep("ASYNC dependencies sanitized", { jobId, removedCount });
    const graph = buildGraph(sanitized, removedCount);
    logStep("ASYNC graph built", { jobId, tasks: graph.tasks.length });

    await setJobResult({
      id: jobId,
      status: "completed",
      resultJson: JSON.stringify(graph),
      rawLlmJson: JSON.stringify(raw ?? null),
    });
    logStep("ASYNC job completed", { jobId });
  } catch (error) {
    await setJobError(jobId, "error", String(error));
    logStep("ASYNC job failed", { jobId, error: String(error) });
  }
}

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.post("/api/jobs", async (req, res) => {
  try {
    await dbReady;
    logStep("ASYNC submit received");
    const transcript = assertTranscript(req.body?.transcript);
    logStep("ASYNC transcript validated", { length: transcript.length });
    const transcriptHash = hashTranscript(transcript);
    const idempotencyMode = process.env.IDEMPOTENCY_MODE ?? "dedupe";

    if (idempotencyMode === "dedupe") {
      const existing = await findLatestJobByHash(transcriptHash);
      if (existing && ["queued", "processing", "completed"].includes(existing.status)) {
        logStep("ASYNC dedupe hit", { jobId: existing.id, status: existing.status });
        const payload: Record<string, unknown> = {
          jobId: existing.id,
          status: existing.status,
        };
        if (existing.status === "completed" && existing.result_json) {
          payload.graph = JSON.parse(existing.result_json);
        }
        return res.json(payload);
      }
    }

    const jobId = crypto.randomUUID();
    await createJob({ id: jobId, transcript, transcriptHash, status: "queued" });
    enqueue(jobId);
    logStep("ASYNC job queued", { jobId });

    res.json({ jobId, status: "queued" });
  } catch (error) {
    logStep("ASYNC submit failed", { error: String(error) });
    res.status(400).json({ error: String(error) });
  }
});

app.get("/api/jobs/:id", async (req, res) => {
  await dbReady;
  const job = await getJob(req.params.id);
  if (!job) {
    return res.status(404).json({ error: "Job not found" });
  }

  const payload: Record<string, unknown> = {
    jobId: job.id,
    status: job.status,
    error: job.error,
  };

  if (job.status === "completed" && job.result_json) {
    payload.graph = JSON.parse(job.result_json);
  }

  res.json(payload);
});

const port = Number(process.env.PORT ?? 3000);

app.listen(port, () => {
  console.log(`InsightBoard Dependency Engine running on http://localhost:${port}`);
});
