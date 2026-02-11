# InsightBoard Dependency Engine

Backend-first implementation for the InsightBoard take-home. Focuses on data integrity: strict schema enforcement, dependency sanitization, cycle detection, and persistence.

## Submission Links
- Live App: <ADD_LIVE_URL_HERE>
- GitHub Repo: <ADD_GITHUB_URL_HERE>

## Level Completed
- Level 1 (Required)
- Level 2 (Bonus: async jobs + idempotency)

## Tech Stack
- Runtime: Node.js + TypeScript
- API: Express
- Validation: Zod
- Persistence: Postgres (via `pg`)
- LLM: OpenAI (with deterministic mock fallback)

## Local Setup
1. Install dependencies

```bash
npm install
```

2. Configure environment

```bash
cp .env.example .env
```

Set `DATABASE_URL` for your Postgres instance and `OPENAI_API_KEY` if you want real LLM output.
If `DATABASE_URL` is missing or points to localhost and Postgres is not running, `npm start` / `npm run dev` will automatically download and start an embedded Postgres instance.
To bypass the bootstrap (e.g., when using a remote DB from your local machine), set `SKIP_DB_BOOTSTRAP=1`.
When using a hosted database that requires SSL (e.g. Render), SSL is enabled automatically. You can force it with `PGSSLMODE=require`.

3. Run the server

```bash
npm run dev
```

Server starts at `http://localhost:3000`.

## React Client (Optional)
See the separate frontend README in `../frontend/README.md`.

## Postgres Setup Commands (Optional)
The app auto-downloads embedded Postgres if a local server is not available, but you can also run Postgres yourself:

### System Postgres (Linux)
```bash
sudo systemctl start postgresql
sudo systemctl enable postgresql
pg_isready
```

### Docker
```bash
docker run --name insightboard-pg \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_DB=insightboard \
  -p 5432:5432 \
  -d postgres:16
```

Then set:
```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/insightboard
```

## API Endpoints

### `POST /api/graphs` (Sync)
Generates tasks immediately.

Request body:
```json
{ "transcript": "..." }
```

Response:
```json
{ "jobId": "...", "status": "completed", "graph": { ... } }
```

### `POST /api/jobs` (Async)
Queues a job and returns `jobId`.

Response:
```json
{ "jobId": "...", "status": "queued" }
```

### `GET /api/jobs/:id`
Poll for status and (if completed) the graph.

## Cycle Detection Algorithm
Depth-first search (DFS) with a recursion stack. When a back-edge is found, all nodes in the current stack segment are marked as part of a cycle and flagged as `Blocked/Error`.

## Idempotency Logic (Level 2)
- Transcripts are hashed (SHA-256).
- With `IDEMPOTENCY_MODE=dedupe` (default), the API returns an existing job for the same transcript instead of creating a new one.
- Set `IDEMPOTENCY_MODE=regenerate` to always create a new job for identical transcripts.

## Persistence
All submissions (transcript + generated graph + raw LLM JSON) are stored in Postgres at `DATABASE_URL`.

## Notes
- If `OPENAI_API_KEY` is not set, a deterministic mock task generator is used to keep the system usable.
- Dependency validation removes any dependency IDs not present in the generated list.

## System Design Diagram

```text
User / Frontend
      |
      |  POST /api/graphs (sync) OR POST /api/jobs (async)
      v
Backend (index.ts)
      |
      |---> LLM (llm.ts)  --> raw tasks JSON
      |---> Validate schema (Zod)
      |---> Sanitize dependencies (graph.ts)
      |---> Detect cycles (graph.ts)
      |---> Build GraphResult (graph.ts)
      |
      +--> Store transcript + result in Postgres (db.ts)
      |
      +--> Response:
           - sync: graph immediately
           - async: jobId, then poll GET /api/jobs/:id
```

## System Design Summary

The system converts a raw meeting transcript into a dependency graph of tasks with strict validation and persistence.

### Pipeline
1. **Extract tasks** with an LLM (`llm.ts`). Output must match a strict JSON schema.
2. **Validate & sanitize** dependencies (`graph.ts`). Any dependency that references a non-existent task ID is removed.
3. **Detect cycles** (`graph.ts`). Tasks involved in circular dependencies are marked `Blocked/Error`.
4. **Persist** the transcript + graph in Postgres (`db.ts`).
5. **Return results** via API:
   - `POST /api/graphs`: synchronous, returns graph immediately.
   - `POST /api/jobs` + `GET /api/jobs/:id`: async job + polling.

### Why this works
- **Data integrity**: strict schema + dependency cleanup prevents hallucinated IDs.
- **Logical consistency**: cycle detection avoids impossible loops.
- **Scalability**: async mode handles slow LLM calls.
- **Auditability**: all inputs/outputs are stored in the database.

### Idempotency
Identical transcripts hash to the same value. With `IDEMPOTENCY_MODE=dedupe`, the API returns the existing job instead of re-running the LLM.

## Example Curl

```bash
curl -X POST http://localhost:3000/api/graphs \
  -H "Content-Type: application/json" \
  -d '{"transcript": "Meeting transcript here..."}'
```

## Sample Transcript
See `samples/input-transcript.txt` for the provided meeting transcript used in this assignment.
