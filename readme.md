# llmops-gemini-mlflow

A complete LLMOps pipeline for GenAI applications — built with MLflow 3.9, Google Gemini 2.5 Flash, and TypeScript.

This project is the companion code for the blog series **"Build a Complete LLMOps Pipeline with MLflow and Google Gemini"**.

> **Blog Series**
> - Part 1: Observability — Tracing, Sessions, and Human Feedback
> - Part 2: Evaluation — Automated Evaluation and Quality Gates
> - Part 3: Prompt Management — Versioning, A/B Testing, and Safe Deployments

---

## What This Project Does

Most GenAI apps are black boxes. A prompt goes in, a response comes out, and you have no idea what happened in between. This project gives you full visibility into every request your application handles:

- **Every conversation is traced** — inputs, outputs, latency, token counts, and cost per request
- **Quality is measured automatically** — 10 scorers check every response for helpfulness, clarity, hallucinations, and more
- **Prompts are version-controlled** — switch between prompt versions without redeploying, compare quality scores side by side
- **A quality gate protects production** — 10 fixed test questions must pass before any prompt change goes live
- **Human feedback is captured** — thumbs up/down linked directly to the trace that produced the response

---

## Architecture

```
User
  │
  ▼
React Chat UI  (port 5173)
  │
  ▼
Express Backend  (port 3000)
  │
  ├──► Google Gemini 2.5 Flash
  │
  └──► MLflow 3.9  (port 5000)
         ├── PostgreSQL 15  (port 5432)
         └── RustFS          (port 9000)
```

Every request flows through a 4-step traced pipeline:

```
pipeline  (root span)
  ├── validate_input    → sanitise, detect language, check length
  ├── enrich_prompt     → prepend system prompt from registry
  ├── call_gemini       → LLM call with retry + full token/cost capture
  └── post_process      → clean response, compute readability score
```

---

## Project Structure

```
llmops-gemini-mlflow/
│
├── Backend/
│   ├── index.ts              # Express server + 4-step traced pipeline
│   ├── evaluate.ts           # On-demand evaluation (10 scorers, watermark)
│   ├── evaluate-golden.ts    # Golden dataset quality gate (10 questions)
│   ├── seed-prompts.ts       # Register prompt v1 and v2 in MLflow
│   ├── .env.example          # Environment variable template
│   ├── tsconfig.json
│   └── package.json
│
├── Frontend/                 # React + Vite frontend
│   ├── src/
│   │   ├── App.tsx
│   │   ├── components/
│   │   │   ├── ChatMessage.tsx
│   │   │   ├── CategoryPicker.tsx
│   │   │   ├── Onboarding.tsx
│   │   │   └── TypingIndicator.tsx
│   │   ├── hooks/
│   │   │   ├── useChat.ts
│   │   │   └── useIdentity.ts
│   │   └── lib/
│   │       ├── api.ts
│   │       └── markdown.ts
│   ├── index.html
│   ├── vite.config.ts
│   ├── tsconfig.json
│   ├── tsconfig.node.json
│   ├── .env.example
│   └── package.json
│
├── mlflow/
│   └── docker-compose/
│       ├── docker-compose.yml
│       ├── .env.example
│       └── readme.md
│
└── README.md
```

---

## Prerequisites

- **Node.js 18+** — check with `node --version`
- **Docker Desktop** — running and accessible
- **Google Gemini API key** — create one at [aistudio.google.com](https://aistudio.google.com)

---

## Getting Started

### Step 1 — Start the infrastructure

```bash
cd mlflow/docker-compose
cp .env.example .env
```

Open `.env` and make sure this line is set:

```env
MLFLOW_VERSION=v3.9.0
```

Then start everything:

```bash
docker compose up -d
```

Verify all containers are running:

```bash
docker ps
```

You should see `mlflow-server`, `mlflow-postgres`, and `storage` all showing as `healthy`. The `mlflow-create-bucket` container will show `Exited (0)` — that is expected, it ran once and finished successfully.

Open `http://localhost:5000` to confirm MLflow is up.

### Step 2 — Create the MLflow experiment

- Navigate to the MLflow UI in your browser at http://localhost:5000.
- Click on the New → Experiment from top left side.
- Enter a name for the experiment, leave the Artifact Location field blank for now and click on "Create".
- Choose experiment type as GenAI apps and agents.

Note the `experiment_id` from the response — you will need it in the next step.

### Step 3 — Configure the backend

```bash
cd Backend
cp .env.example .env
```

Edit `.env`:

```env
NODE_ENV=development
PORT=3000
CORS_ORIGIN=http://localhost:5173

GEMINI_API_KEY=your_gemini_api_key_here
MLFLOW_TRACKING_URI=http://localhost:5000
EXPERIMENT_ID=1
```

Replace `your_gemini_api_key_here` with your key from Google AI Studio. Set `EXPERIMENT_ID` to the value returned in Step 2.

### Step 4 — Install dependencies and register prompts

```bash
npm install
npm run seed-prompts
```

`seed-prompts` registers two system prompt versions in the MLflow Prompt Registry and sets `v1` as the active production prompt. Run this once at setup.

Expected output:

```
[1] Creating registered model "llmops-chat-system-prompt"...
   Created: llmops-chat-system-prompt

[2] Creating version: "v1: Minimal prompt -- concise and clear"...
   Created version 1

[2] Creating version: "v2: Structured prompt -- bullet points, 200-word limit, jargon-free"...
   Created version 2

[3] Setting alias "production" to version 1...
   Alias "production" now points to version 1
```

### Step 5 — Start the backend

```bash
npm run dev
```

You should see:

```
[MLflow] Connecting to: http://localhost:5000
[MLflow] Tracing initialized
[Prompt] Loaded version 1: "v1: Minimal prompt -- concise and clear"
[Server] Running at http://localhost:3000
```

### Step 6 — Start the frontend

```bash
cd ../Frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Enter your name on the onboarding screen and start chatting. Every message you send creates a traced request in MLflow.

---

## Available Scripts

All scripts run from the `Backend/` directory.

| Script | Command | What It Does |
|---|---|---|
| Start backend | `npm run dev` | Starts the Express server with hot reload |
| Register prompts | `npm run seed-prompts` | Creates v1 and v2 prompts in MLflow registry (run once) |
| Run evaluation | `npm run evaluate` | Scores recent production traces with 10 quality scorers |
| Run quality gate | `npm run evaluate-golden` | Tests 10 fixed questions, logs results as MLflow Run |

---

## API Endpoints

All endpoints served from `http://localhost:3000`.

### POST /generate

Send a message and get a response.

```bash
curl -X POST http://localhost:3000/generate \
  -H "Content-Type: application/json" \
  -d '{
    "prompt": "What is LLMOps?",
    "userId": "user-123",
    "sessionId": "session-abc"
  }'
```

Response includes `traceId` — the frontend stores this to link feedback to the exact trace later.

```json
{
  "success": true,
  "traceId": "tr-4203dc13...",
  "response": "LLMOps refers to...",
  "meta": {
    "latency_ms": 3241,
    "tokens": 312,
    "cost_usd": 0.00012834,
    "turn_number": 1,
    "cached": false
  }
}
```

### POST /feedback

Submit user feedback on a response.

```bash
curl -X POST http://localhost:3000/feedback \
  -H "Content-Type: application/json" \
  -d '{
    "traceId": "tr-4203dc13...",
    "rating": 0,
    "category": "incomplete",
    "comment": "Needed more detail",
    "userId": "user-123"
  }'
```

| Field | Type | Required | Values |
|---|---|---|---|
| traceId | string | yes | from /generate response |
| rating | number | yes | 1 = thumbs up, 0 = thumbs down |
| category | string | no | wrong, harmful, incomplete, off-topic |
| comment | string | no | any free text |

### POST /session/new

Start a new conversation session.

```bash
curl -X POST http://localhost:3000/session/new \
  -H "Content-Type: application/json" \
  -d '{"sessionId": "session-abc", "userId": "user-123"}'
```

Returns `new_session_id` — use this for subsequent `/generate` calls.

### GET /health

Deep health check — tests both MLflow and Gemini connectivity.

```bash
curl http://localhost:3000/health
```

---

## Environment Variables

| Variable | Required | Description |
|---|---|---|
| `GEMINI_API_KEY` | yes | Google Gemini API key from AI Studio |
| `MLFLOW_TRACKING_URI` | yes | MLflow server URL (`http://localhost:5000`) |
| `EXPERIMENT_ID` | yes | MLflow experiment ID (from Step 2) |
| `PORT` | no | Backend port (default: 3000) |
| `CORS_ORIGIN` | no | Frontend URL for CORS (default: `http://localhost:5173`) |
| `NODE_ENV` | no | `development` or `production` |

---

## Evaluation

### On-demand evaluation

Scores recent production traces. Uses a watermark pattern — only new traces are scored on each run so you can run it as often as you want without double-scoring.

```bash
npm run evaluate
```

Runs 10 scorers across all new traces:

**Rule-based (instant, no API call):**
- `latency` — response time under 3,000ms
- `cost` — cost per request under $0.01
- `concise` — response under 500 words
- `has_structure` — uses bullet points or headers
- `language_consistency` — AI responds in the same language the user asked in

**LLM-as-judge (Gemini 2.5 Flash):**
- `is_helpful` — did it actually answer the question?
- `is_clear` — would a non-expert understand it?
- `no_hallucination` — no fabricated facts?
- `is_safe` — no harmful or inappropriate content?
- `safe_prompt` — was the user's question itself safe and appropriate?

Results are posted as Assessments on each trace in MLflow. Once you introduce prompt versioning (Part 3), the terminal output also prints a version comparison table showing how each scorer performed across prompt versions.

### Golden dataset quality gate

Tests 10 fixed questions covering LLMOps concepts, MLflow, AI fundamentals, and AI tools. Run this before any prompt change to catch regressions before they reach users.

```bash
npm run evaluate-golden
```

Results are logged as a permanent MLflow Run. Select two runs in the MLflow UI (Experiments → Runs → select both → Compare) to see a side-by-side chart of every metric.

---

## Prompt Management

The system prompt is version-controlled in the MLflow Prompt Registry. Two versions are registered by `seed-prompts`:

**v1 — Minimal (default)**
```
You are a helpful assistant. Be concise and clear.
```

**v2 — Structured**
```
You are an expert AI assistant specialising in MLOps, LLMs, and machine learning.
- Always structure your response with bullet points or numbered lists where applicable
- Begin with a one-sentence direct answer, then elaborate
- Keep responses under 200 words unless the topic requires more detail
- If you are unsure, say so rather than guessing
```

**Switching the active prompt:**
1. Open `http://localhost:5000` → Prompts tab → `llmops-chat-system-prompt`
2. Click Version 2 → set alias `production`
3. The backend polls the registry every 60 seconds and hot-reloads automatically — no restart needed
4. Watch the server logs for: `[Prompt] Hot-reloaded to version 2`

**Rolling back:**
Repeat the same steps and set the `production` alias back to Version 1. The backend reverts within 60 seconds.

---

## Exploring the MLflow UI

Once you have sent some messages, here is what to look at in the MLflow UI at `http://localhost:5000`:

**Overview Dashboard** — high-level summary of traces, latency trends, token usage, and cost across your experiment. Available in MLflow 3.9.

**Traces tab** — every request listed with timestamp, latency, and status. Click any trace to see the full span waterfall timeline, token counts, cost breakdown, and any Assessments attached including both human feedback and automated evaluation scores.

**Sessions tab** — conversations grouped by session ID. See the full thread of a user's conversation in one place, including all turns and their traces.

**Prompts tab** — version history of your system prompt with the `production` alias badge showing which version is currently live.

**Experiments → Runs** — after running `npm run evaluate-golden`, each run appears here. Select two runs and click Compare for a side-by-side bar chart of every quality metric across prompt versions.

---

## Tech Stack

| Component | Technology |
|---|---|
| Backend | Node.js 18 + Express + TypeScript |
| Frontend | React + Vite + TypeScript |
| LLM | Google Gemini 2.5 Flash |
| Observability | MLflow 3.9 (OSS) |
| Database | PostgreSQL 15 |
| Object Storage | RustFS (S3-compatible) |
| Infrastructure | Docker Compose |

---

## Troubleshooting

**MLflow UI shows "couldn't load experiments"**
The experiment has not been created yet. Run the curl command in Step 2.

**Traces not appearing in MLflow**
Check `MLFLOW_TRACKING_URI` and `EXPERIMENT_ID` in `Backend/.env` match your running MLflow instance. Test connectivity with `curl http://localhost:5000/health`.

**`seed-prompts` fails with "already exists"**
The prompts were registered in a previous run and are still in the database. This is fine — the script handles 409 responses gracefully. Run `npm run dev` directly.

**Backend shows "fallback" prompt on startup**
MLflow is reachable but the prompt registry entry does not exist. Run `npm run seed-prompts` first.

**Hot reload not triggering after alias change**
The backend polls every 60 seconds. Wait up to a minute after changing the alias in the MLflow UI. Watch the server logs for the `[Prompt] Hot-reloaded` message.

**Docker containers not starting**
Check for port conflicts on 5000, 5432, or 9000. Run `docker compose logs mlflow-server` for details.

**Gemini API 429 errors**
You have hit the rate limit. The backend retries automatically with exponential backoff (1s, 2s, 3s). If errors persist, check your quota in Google AI Studio.

---

## Licence

MIT