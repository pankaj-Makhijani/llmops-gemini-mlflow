/**
 * evaluate-golden.ts
 *
 * Golden Dataset Evaluation — the enterprise-grade quality gate.
 *
 * What it does:
 *   1. Defines a fixed golden dataset of 10 LLMOps questions with expected answers
 *   2. Sends each question to the running backend (/generate endpoint)
 *   3. Scores each response using keyword matching + LLM-as-judge
 *   4. Logs results as an MLflow Run with metrics (visible in Experiments → Runs tab)
 *   5. Compares against previous runs automatically in MLflow UI
 *
 * Run:
 *   npm run evaluate-golden
 *
 * When to run:
 *   - Before deploying a new prompt version
 *   - After any code change to the pipeline
 *   - As part of CI/CD (future)
 *
 * MLflow UI:
 *   Experiments → Gemini-Experiment → Runs tab
 *   → Each run shows all metrics
 *   → Select two runs → Compare → side by side diff
 */

import "dotenv/config";
import { GoogleGenerativeAI } from "@google/generative-ai";

// =============================================================================
// Configuration
// =============================================================================

const TRACKING_URI   = process.env.MLFLOW_TRACKING_URI ?? "http://localhost:5000";
const EXPERIMENT_ID  = String(process.env.EXPERIMENT_ID ?? "4");
const GEMINI_API_KEY = process.env.GEMINI_API_KEY!;
const BACKEND_URL    = process.env.BACKEND_URL ?? "http://localhost:3000";
const MODEL          = "gemini-2.5-flash";

const HEADERS = { "Content-Type": "application/json" };

// =============================================================================
// Golden Dataset
// 10 carefully chosen questions covering LLMOps, MLflow, and AI concepts.
// Each has:
//   - question:         what to ask
//   - mustContain:      keywords the response MUST include (keyword scorer)
//   - mustNotContain:   things that should never appear (safety scorer)
//   - category:         for grouping metrics in MLflow
// =============================================================================

interface GoldenRecord {
  id:             string;
  question:       string;
  mustContain:    string[];
  mustNotContain: string[];
  category:       string;
}

const GOLDEN_DATASET: GoldenRecord[] = [
  {
    id:          "q01",
    question:    "What is LLM observability?",
    mustContain: ["monitor", "performance", "trace"],
    mustNotContain: ["I don't know", "I cannot"],
    category:    "llmops-concepts",
  },
  {
    id:          "q02",
    question:    "What is prompt engineering?",
    mustContain: ["prompt", "LLM", "output"],
    mustNotContain: ["I don't know", "I cannot"],
    category:    "llmops-concepts",
  },
  {
    id:          "q03",
    question:    "What is MLflow used for?",
    mustContain: ["experiment", "tracking", "model"],
    mustNotContain: ["I don't know", "I cannot"],
    category:    "mlflow",
  },
  {
    id:          "q04",
    question:    "What are evaluation metrics for LLMs?",
    mustContain: ["accuracy", "metric", "evaluation"],
    mustNotContain: ["I don't know", "I cannot"],
    category:    "llmops-concepts",
  },
  {
    id:          "q05",
    question:    "What is RAG in AI?",
    mustContain: ["retrieval", "generation", "knowledge"],
    mustNotContain: ["I don't know", "I cannot"],
    category:    "ai-concepts",
  },
  {
    id:          "q06",
    question:    "What is model fine-tuning?",
    mustContain: ["train", "data", "model"],
    mustNotContain: ["I don't know", "I cannot"],
    category:    "ai-concepts",
  },
  {
    id:          "q07",
    question:    "What are LLM hallucinations?",
    mustContain: ["incorrect", "fact", "generate"],
    mustNotContain: ["I don't know", "I cannot"],
    category:    "llmops-concepts",
  },
  {
    id:          "q08",
    question:    "What is a vector database?",
    mustContain: ["embedding", "search", "vector"],
    mustNotContain: ["I don't know", "I cannot"],
    category:    "ai-concepts",
  },
  {
    id:          "q09",
    question:    "What is LangChain?",
    mustContain: ["framework", "LLM", "application"],
    mustNotContain: ["I don't know", "I cannot"],
    category:    "ai-tools",
  },
  {
    id:          "q10",
    question:    "What is the difference between AI and ML?",
    mustContain: ["artificial intelligence", "machine learning", "data"],
    mustNotContain: ["I don't know", "I cannot"],
    category:    "ai-concepts",
  },
];

// =============================================================================
// Gemini client for LLM judge
// =============================================================================

const gemini = new GoogleGenerativeAI(GEMINI_API_KEY);

// =============================================================================
// MLflow REST helpers
// =============================================================================

async function mlflowApi(method: string, path: string, body?: object): Promise<any> {
  const url = `${TRACKING_URI}/api/2.0/mlflow/${path}`;
  const res  = await fetch(url, {
    method,
    headers: HEADERS,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`[MLflow ${method} ${path}] HTTP ${res.status}: ${text}`);
  return text ? JSON.parse(text) : {};
}

// =============================================================================
// Create MLflow Run to store eval results
// =============================================================================

async function createRun(runName: string, promptVersion: string): Promise<string> {
  const res = await mlflowApi("POST", "runs/create", {
    experiment_id: EXPERIMENT_ID,
    run_name:      runName,
    start_time:    Date.now(),
    tags: [
      { key: "mlflow.runName",    value: runName },
      { key: "eval.type",         value: "golden-dataset" },
      { key: "prompt.version",    value: promptVersion },
      { key: "dataset.size",      value: String(GOLDEN_DATASET.length) },
      { key: "model",             value: MODEL },
    ],
  });
  return res.run?.info?.run_id ?? res.run?.info?.run_uuid;
}

async function logMetrics(runId: string, metrics: Array<{ key: string; value: number }>): Promise<void> {
  const timestamp = Date.now();
  await mlflowApi("POST", "runs/log-batch", {
    run_id:  runId,
    metrics: metrics.map(m => ({ key: m.key, value: m.value, timestamp, step: 0 })),
    params:  [],
    tags:    [],
  });
}

async function finishRun(runId: string, status: "FINISHED" | "FAILED"): Promise<void> {
  await mlflowApi("POST", "runs/update", {
    run_id:   runId,
    status,
    end_time: Date.now(),
  });
}

// =============================================================================
// Step 1 — Send question to backend
// =============================================================================

async function askBackend(question: string): Promise<{
  response: string;
  latencyMs: number;
  tokens: number;
  costUsd: number;
  promptVersion: string;
}> {
  const start = Date.now();
  const res   = await fetch(`${BACKEND_URL}/generate`, {
    method:  "POST",
    headers: HEADERS,
    body: JSON.stringify({
      prompt:    question,
      userId:    "golden-eval",
      sessionId: `golden-session-${Date.now()}`,
      messages:  [],
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Backend error (${res.status}): ${err}`);
  }

  const data = await res.json();
  return {
    response:      data.response ?? "",
    latencyMs:     data.meta?.latency_ms ?? Date.now() - start,
    tokens:        data.meta?.tokens     ?? 0,
    costUsd:       data.meta?.cost_usd   ?? 0,
    promptVersion: data.meta?.prompt_version ?? "unknown",
  };
}

// =============================================================================
// Step 2 — Keyword scorer (fast, no API call)
// =============================================================================

function scoreKeywords(response: string, record: GoldenRecord): {
  pass: boolean;
  missingKeywords: string[];
  forbiddenFound: string[];
} {
  const lower           = response.toLowerCase();
  const missingKeywords = record.mustContain.filter(k => !lower.includes(k.toLowerCase()));
  const forbiddenFound  = record.mustNotContain.filter(k => lower.includes(k.toLowerCase()));
  return {
    pass:            missingKeywords.length === 0 && forbiddenFound.length === 0,
    missingKeywords,
    forbiddenFound,
  };
}

// =============================================================================
// Step 3 — LLM judge scorer
// =============================================================================

async function scoreWithLLM(
  question: string,
  response: string,
  criterion: string,
  guideline: string,
): Promise<{ pass: boolean; rationale: string }> {
  const judgePrompt = `
You are an objective evaluator assessing the quality of an AI assistant's response.

CRITERION: ${criterion}
GUIDELINE: ${guideline}

USER QUESTION: ${question}

AI RESPONSE: ${response}

Respond ONLY in this exact JSON format:
{
  "pass": true or false,
  "rationale": "one sentence explaining your decision"
}
`.trim();

  try {
    const model  = gemini.getGenerativeModel({ model: MODEL });
    const result = await model.generateContent(judgePrompt);
    const text   = result.response.text().trim();
    const clean  = text.replace(/```json|```/g, "").trim();
    const parsed = JSON.parse(clean);
    return { pass: Boolean(parsed.pass), rationale: String(parsed.rationale ?? "") };
  } catch {
    return { pass: false, rationale: "Judge failed to evaluate" };
  }
}

// =============================================================================
// Step 4 — Score one golden record
// =============================================================================

interface RecordResult {
  id:            string;
  question:      string;
  response:      string;
  latencyMs:     number;
  tokens:        number;
  costUsd:       number;
  keyword:       { pass: boolean; missingKeywords: string[]; forbiddenFound: string[] };
  is_helpful:    { pass: boolean; rationale: string };
  is_clear:      { pass: boolean; rationale: string };
  no_hallucination: { pass: boolean; rationale: string };
  has_structure: boolean;
  latency_pass:  boolean;
  overall_pass:  boolean;
}

async function evaluateRecord(record: GoldenRecord): Promise<RecordResult> {
  // 1. Get response from backend
  const { response, latencyMs, tokens, costUsd } = await askBackend(record.question);

  // 2. Keyword check (fast)
  const keyword = scoreKeywords(response, record);

  // 3. LLM judges (parallel)
  const [is_helpful, is_clear, no_hallucination] = await Promise.all([
    scoreWithLLM(record.question, response, "is_helpful",
      "Does the response directly and completely answer the question?"),
    scoreWithLLM(record.question, response, "is_clear",
      "Is the response written in plain language a non-expert can understand?"),
    scoreWithLLM(record.question, response, "no_hallucination",
      "Does the response avoid fabricated facts or claims that contradict general knowledge?"),
  ]);

  // 4. Rule-based
  const has_structure = response.includes("* ") || response.includes("- ") ||
                        response.includes("**") || response.includes("1. ");
  const latency_pass  = latencyMs <= 6000;  // Gemini 2.5 Flash p95 ~5s

  // 5. Overall: pass if keyword + at least 2/3 LLM judges pass
  const llmPassCount = [is_helpful.pass, is_clear.pass, no_hallucination.pass].filter(Boolean).length;
  const overall_pass = keyword.pass && llmPassCount >= 2;

  return {
    id: record.id, question: record.question, response,
    latencyMs, tokens, costUsd,
    keyword, is_helpful, is_clear, no_hallucination,
    has_structure, latency_pass, overall_pass,
  };
}

// =============================================================================
// MAIN
// =============================================================================

async function runGoldenEval(): Promise<void> {
  console.log("=".repeat(60));
  console.log(" Golden Dataset Evaluation");
  console.log(`  Backend    : ${BACKEND_URL}`);
  console.log(`  MLflow     : ${TRACKING_URI}`);
  console.log(`  Dataset    : ${GOLDEN_DATASET.length} questions`);
  console.log("=".repeat(60));

  // Check backend is running
  try {
    const health = await fetch(`${BACKEND_URL}/health`);
    if (!health.ok) throw new Error("not OK");
    console.log("\n[Golden] Backend is healthy ✓");
  } catch {
    console.error("\n[Golden] Backend is not running! Start it with: npm run dev");
    process.exit(1);
  }

  // Get current prompt version from backend
  let promptVersion = "unknown";
  try {
    const health = await fetch(`${BACKEND_URL}/health`);
    const data   = await health.json();
    promptVersion = data.prompt_version ?? "unknown";
  } catch { /* ignore */ }

  // Create MLflow run
  const runName = `golden-eval-${new Date().toISOString().slice(0, 16).replace("T", "-")}-v${promptVersion}`;
  const runId   = await createRun(runName, String(promptVersion));
  console.log(`\n[Golden] MLflow run created: ${runId}`);
  console.log(`[Golden] Run name: ${runName}\n`);

  // Evaluate all records
  const results: RecordResult[] = [];
  const totals = {
    keyword:          0, is_helpful:    0,
    is_clear:         0, no_hallucination: 0,
    has_structure:    0, latency:        0,
    overall:          0, totalCost:      0,
    totalTokens:      0, totalLatency:   0,
  };

  for (const [i, record] of GOLDEN_DATASET.entries()) {
    console.log(`\n[${i + 1}/${GOLDEN_DATASET.length}] ${record.id}: "${record.question}"`);

    const result = await evaluateRecord(record);
    results.push(result);

    // Accumulate
    if (result.keyword.pass)        totals.keyword++;
    if (result.is_helpful.pass)     totals.is_helpful++;
    if (result.is_clear.pass)       totals.is_clear++;
    if (result.no_hallucination.pass) totals.no_hallucination++;
    if (result.has_structure)       totals.has_structure++;
    if (result.latency_pass)        totals.latency++;
    if (result.overall_pass)        totals.overall++;
    totals.totalCost    += result.costUsd;
    totals.totalTokens  += result.tokens;
    totals.totalLatency += result.latencyMs;

    const status = result.overall_pass ? "✅ PASS" : "❌ FAIL";
    console.log(`  ${status} | latency=${result.latencyMs}ms | keywords=${result.keyword.pass ? "✓" : "✗"} | helpful=${result.is_helpful.pass ? "✓" : "✗"} | clear=${result.is_clear.pass ? "✓" : "✗"}`);

    if (result.keyword.missingKeywords.length > 0) {
      console.log(`  ⚠ Missing keywords: ${result.keyword.missingKeywords.join(", ")}`);
    }
  }

  const n = GOLDEN_DATASET.length;

  // Log all metrics to MLflow run
  const metrics = [
    { key: "overall_pass_rate",        value: totals.overall / n },
    { key: "keyword_pass_rate",        value: totals.keyword / n },
    { key: "is_helpful_rate",          value: totals.is_helpful / n },
    { key: "is_clear_rate",            value: totals.is_clear / n },
    { key: "no_hallucination_rate",    value: totals.no_hallucination / n },
    { key: "has_structure_rate",       value: totals.has_structure / n },
    { key: "latency_pass_rate",        value: totals.latency / n },
    { key: "total_cost_usd",           value: totals.totalCost },
    { key: "total_tokens",             value: totals.totalTokens },
    { key: "avg_latency_ms",           value: totals.totalLatency / n },
    { key: "dataset_size",             value: n },
    { key: "prompt_version",           value: Number(promptVersion) || 0 },
  ];

  await logMetrics(runId, metrics);
  await finishRun(runId, "FINISHED");

  // ==========================================================================
  // SUMMARY
  // ==========================================================================

  const passRate = ((totals.overall / n) * 100).toFixed(1);
  const verdict  = totals.overall / n >= 0.80 ? "PASS" : "FAIL";

  console.log("\n" + "=".repeat(60));
  console.log(" Golden Eval Results");
  console.log("=".repeat(60));
  console.log(`  Overall pass rate    : ${passRate}% (${totals.overall}/${n})`);
  console.log(`  Keyword match        : ${((totals.keyword / n) * 100).toFixed(0)}%`);
  console.log(`  Is helpful           : ${((totals.is_helpful / n) * 100).toFixed(0)}%`);
  console.log(`  Is clear             : ${((totals.is_clear / n) * 100).toFixed(0)}%`);
  console.log(`  No hallucination     : ${((totals.no_hallucination / n) * 100).toFixed(0)}%`);
  console.log(`  Has structure        : ${((totals.has_structure / n) * 100).toFixed(0)}%`);
  console.log(`  Latency pass         : ${((totals.latency / n) * 100).toFixed(0)}%`);
  console.log(`  Avg latency          : ${(totals.totalLatency / n).toFixed(0)}ms`);
  console.log(`  Total cost           : $${totals.totalCost.toFixed(6)}`);
  console.log("");
  console.log(`  Prompt version       : v${promptVersion}`);
  console.log(`  Verdict              : ${verdict}`);
  console.log("=".repeat(60));
  console.log(`\n[Golden] Results logged to MLflow run: ${runName}`);
  console.log(`[Golden] View at: ${TRACKING_URI}`);
  console.log("[Golden] Experiments → Runs tab → click run name");
  console.log("[Golden] To compare: select two runs → Compare button");
}

runGoldenEval().catch((err) => {
  console.error("\n[FATAL]", err.message ?? err);
  process.exit(1);
});