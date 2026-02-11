import { z } from "zod";
import { Task, Priority } from "./types.js";

const prioritySchema = z.preprocess(
  (value) => (typeof value === "string" ? value.trim().toLowerCase() : value),
  z.enum(["high", "medium", "low"])
);

const dependenciesSchema = z.preprocess(
  (value) => (Array.isArray(value) ? value : []),
  z.array(z.string())
);

const taskSchema = z.object({
  id: z.string().min(1),
  description: z.string().min(1),
  priority: prioritySchema,
  dependencies: dependenciesSchema.optional().default([]),
});

const tasksArraySchema = z.array(taskSchema).min(1);

const outputSchema = z.object({
  tasks: tasksArraySchema,
});

function normalizeTasks(tasks: Task[]): Task[] {
  return tasks.map((task) => ({
    id: task.id.trim(),
    description: task.description.trim(),
    priority: task.priority.toLowerCase() as Priority,
    dependencies: (task.dependencies ?? [])
      .map((dep) => dep.trim())
      .filter((dep) => dep.length > 0),
  }));
}

function extractJson(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return JSON.parse(trimmed);
  }

  const firstObj = trimmed.indexOf("{");
  const lastObj = trimmed.lastIndexOf("}");
  if (firstObj !== -1 && lastObj !== -1) {
    return JSON.parse(trimmed.slice(firstObj, lastObj + 1));
  }

  const firstArr = trimmed.indexOf("[");
  const lastArr = trimmed.lastIndexOf("]");
  if (firstArr !== -1 && lastArr !== -1) {
    return JSON.parse(trimmed.slice(firstArr, lastArr + 1));
  }

  throw new Error("No JSON object or array found in LLM output");
}

function detectPriority(text: string): Priority {
  const lowered = text.toLowerCase();
  if (lowered.includes("p0") || lowered.includes("blocker") || lowered.includes("showstopper")) {
    return "high";
  }
  if (lowered.includes("low-priority") || lowered.includes("backlog") || lowered.includes("not urgent")) {
    return "low";
  }
  return "medium";
}

function generateMockTasks(transcript: string): Task[] {
  console.log("[LLM] Using mock task generator");
  const lines = transcript
    .split(/\n|[.!?]/)
    .map((line) => line.replace(/^\*\*.*?\*\*:?\s*/g, "").trim())
    .filter((line) => line.length > 0);

  const candidates = lines.filter((line) =>
    /(need to|needs to|must|should|will|please|by\s|hard dependency|priority|blocker|showstopper)/i.test(line)
  );

  const selected = (candidates.length >= 3 ? candidates : lines).slice(0, 8);

  const tasks: Task[] = selected.map((line, index) => ({
    id: `T${index + 1}`,
    description: line.slice(0, 160),
    priority: detectPriority(line),
    dependencies: [],
  }));

  const normalizeName = (value: string) => value.trim().toLowerCase();
  const idByName = new Map<string, string>();
  const depPairs: Array<{ subjectId: string; depName: string }> = [];

  selected.forEach((line, index) => {
    const subjectMatch = line.match(/^(task\s+[a-z0-9_-]+)/i);
    if (subjectMatch) {
      idByName.set(normalizeName(subjectMatch[1]), `T${index + 1}`);
    }

    const dependsMatch = line.match(/depends on\s+(task\s+[a-z0-9_-]+)/i);
    if (subjectMatch && dependsMatch) {
      depPairs.push({
        subjectId: `T${index + 1}`,
        depName: normalizeName(dependsMatch[1]),
      });
    }
  });

  for (const pair of depPairs) {
    const depId = idByName.get(pair.depName);
    if (!depId || depId === pair.subjectId) continue;
    const task = tasks.find((item) => item.id === pair.subjectId);
    if (!task) continue;
    if (!task.dependencies.includes(depId)) {
      task.dependencies.push(depId);
    }
  }

  return tasks;
}

export async function generateTasks(transcript: string): Promise<{ tasks: Task[]; raw: unknown }> {
  const mode = process.env.LLM_MODE ?? "auto";
  const apiKey = process.env.OPENAI_API_KEY;

  console.log("[LLM] generateTasks start", { mode, hasApiKey: Boolean(apiKey) });
  if (mode === "mock" || !apiKey) {
    return { tasks: normalizeTasks(generateMockTasks(transcript)), raw: { mode: "mock" } };
  }

  const model = process.env.OPENAI_MODEL ?? "gpt-4o-mini";
  const prompt = `You are a backend service that extracts project tasks from meeting transcripts.
Return ONLY JSON with this exact schema:
{
  "tasks": [
    { "id": "T1", "description": "...", "priority": "high|medium|low", "dependencies": ["T2"] }
  ]
}
Rules:
- Use unique IDs.
- Use only lowercase priorities: high, medium, low.
- dependencies must reference IDs in the same list.
- Output must be valid JSON with no extra text.`;

  try {
    console.log("[LLM] Calling OpenAI", { model });
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          { role: "system", content: prompt },
          { role: "user", content: transcript },
        ],
      }),
    });

    if (!response.ok) {
      throw new Error(`OpenAI API error: ${response.status} ${response.statusText}`);
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };

    const content = data.choices?.[0]?.message?.content ?? "";
    const parsedJson = extractJson(content);
    const tasks = Array.isArray(parsedJson)
      ? tasksArraySchema.parse(parsedJson)
      : outputSchema.parse(parsedJson).tasks;
    const normalized = normalizeTasks(tasks);
    console.log("[LLM] OpenAI response parsed", { tasks: normalized.length });
    return { tasks: normalized, raw: parsedJson };
  } catch (error) {
    if (mode === "auto") {
      console.log("[LLM] Falling back to mock", { error: String(error) });
      return {
        tasks: normalizeTasks(generateMockTasks(transcript)),
        raw: { mode: "fallback", error: String(error) },
      };
    }
    throw error;
  }
}
