import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import * as mlflow from "mlflow-tracing";
import { GoogleGenerativeAI } from "@google/generative-ai";

// =============================================================================
// Constants & Configuration
// =============================================================================

const TRACKING_URI   = process.env.MLFLOW_TRACKING_URI!;
const EXPERIMENT_ID  = String(process.env.EXPERIMENT_ID!);
const GEMINI_API_KEY = process.env.GEMINI_API_KEY!;
const MODEL          = "gemini-2.5-flash";
const PORT           = Number(process.env.PORT ?? 3000);
const APP_VERSION    = process.env.npm_package_version ?? "1.0.0";
const ENVIRONMENT    = process.env.NODE_ENV ?? "development";
const CORS_ORIGIN    = process.env.CORS_ORIGIN ?? "*";  // set to UI origin in production

// Gemini 2.5 Flash pricing (per 1M tokens)
const PRICE_INPUT_PER_M  = 0.30;
const PRICE_OUTPUT_PER_M = 2.50;

// Input validation limits
const MAX_PROMPT_LENGTH   = 2000;  // characters
const MAX_HISTORY_TURNS   = 20;    // message pairs to send to Gemini

// Rate limiting: requests per window per userId
const RATE_LIMIT_MAX      = 10;    // max requests
const RATE_LIMIT_WINDOW   = 60_000; // per 60 seconds

// Feedback categories -- matches what UI will send
const VALID_CATEGORIES = new Set(["wrong", "harmful", "incomplete", "off-topic"]);

// =============================================================================
// Safety net
// =============================================================================

process.on("uncaughtException",  (err) => console.error("[FATAL] Uncaught exception:", err));
process.on("unhandledRejection", (err) => console.error("[FATAL] Unhandled rejection:", err));

// =============================================================================
// Validate env vars
// =============================================================================

if (!TRACKING_URI || !EXPERIMENT_ID || !GEMINI_API_KEY) {
  console.error("[ERROR] Missing required environment variables: MLFLOW_TRACKING_URI, EXPERIMENT_ID, GEMINI_API_KEY");
  process.exit(1);
}

// =============================================================================
// Initialize MLflow
// =============================================================================

console.log("[MLflow] Connecting to:", TRACKING_URI);
try {
  await mlflow.init({ trackingUri: TRACKING_URI, experimentId: EXPERIMENT_ID });
  console.log("[MLflow] Tracing initialized");
} catch (err) {
  console.error("[MLflow] Init failed:", err);
  process.exit(1);
}

// =============================================================================
// Prompt Registry -- load active system prompt from MLflow at startup
// =============================================================================

const PROMPT_NAME    = "llmops-chat-system-prompt";
const PROMPT_ALIAS   = "production";
const PROMPT_FALLBACK = "You are a helpful assistant. Be concise and clear.";

interface PromptInfo {
  template:      string;
  version:       number;
  commitMessage: string;
}

async function loadPromptFromRegistry(): Promise<PromptInfo> {
  try {
    // Load model version by alias via MLflow REST API
    const url = `${TRACKING_URI}/api/2.0/mlflow/registered-models/alias?name=${encodeURIComponent(PROMPT_NAME)}&alias=${PROMPT_ALIAS}`;
    const res  = await fetch(url);

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${await res.text()}`);
    }

    const data    = await res.json();
    const mv      = data.model_version;
    const version = Number(mv?.version ?? 0);

    // Template is stored as a tag: mlflow.prompt.template
    const tags: Array<{ key: string; value: string }> = mv?.tags ?? [];
    const template      = tags.find(t => t.key === "mlflow.prompt.template")?.value      ?? PROMPT_FALLBACK;
    const commitMessage = tags.find(t => t.key === "mlflow.prompt.commit_message")?.value ?? "unknown";

    return { template, version, commitMessage };
  } catch (err: any) {
    console.warn(`[Prompt] Could not load from registry (${err.message}) -- using fallback`);
    return { template: PROMPT_FALLBACK, version: 0, commitMessage: "fallback" };
  }
}

const promptInfo = await loadPromptFromRegistry();
let   SYSTEM_PROMPT = promptInfo.template;
let   activeVersion = promptInfo.version;

console.log(`[Prompt] Loaded version ${promptInfo.version}: "${promptInfo.commitMessage}"`);
console.log(`[Prompt] Template: ${SYSTEM_PROMPT.slice(0, 80)}...`);

// Hot reload -- poll every 60s, swap prompt without restart
setInterval(async () => {
  const latest = await loadPromptFromRegistry();
  if (latest.version !== activeVersion) {
    SYSTEM_PROMPT = latest.template;
    activeVersion = latest.version;
    console.log(`[Prompt] Hot-reloaded to version ${latest.version}: "${latest.commitMessage}"`);
  }
}, 60_000);

// =============================================================================
// Gemini client
// =============================================================================

const client = new GoogleGenerativeAI(GEMINI_API_KEY);

// =============================================================================
// In-memory stores
// These reset on server restart -- acceptable for demo/POC
// For production, move to Redis or a DB
// =============================================================================

// sessionId -> turn count
const sessionTurnMap = new Map<string, number>();

// userId -> Set of sessionIds (conversation history per session)
const seenUsers = new Set<string>();

// Rate limiter: userId -> { count, windowStart }
const rateLimitMap = new Map<string, { count: number; windowStart: number }>();

// Server start time for uptime reporting
const SERVER_START_TIME = Date.now();

// Request counters for /health
let totalRequests = 0;
let totalErrors   = 0;

// =============================================================================
// HELPERS
// =============================================================================

// Detect script/language from Unicode ranges
function detectLanguage(text: string): string {
  if (/[\u0900-\u097F]/.test(text)) return "hindi-devanagari";
  if (/[\u0600-\u06FF]/.test(text)) return "arabic";
  if (/[\u4E00-\u9FFF]/.test(text)) return "chinese";
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(text)) return "japanese";
  return "latin";
}

// Detect if prompt is a question
function isQuestion(text: string): boolean {
  const t = text.trim();
  return t.endsWith("?") ||
    /^(what|who|where|when|why|how|is|are|can|could|should|kya|kaun|kab|kahan|kyun|kaise)/i.test(t);
}

// Rough Flesch reading ease score
function fleschReadingEase(text: string): number {
  const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 0).length || 1;
  const words     = text.trim().split(/\s+/).length || 1;
  const syllables = text.split(/[aeiouAEIOU]/).length - 1 || 1;
  return Math.max(0, Math.min(100,
    206.835 - 1.015 * (words / sentences) - 84.6 * (syllables / words)
  ));
}

// Rate limiter -- returns true if request is allowed
function checkRateLimit(userId: string): { allowed: boolean; retryAfterMs: number } {
  const now    = Date.now();
  const record = rateLimitMap.get(userId);

  if (!record || (now - record.windowStart) > RATE_LIMIT_WINDOW) {
    // New window
    rateLimitMap.set(userId, { count: 1, windowStart: now });
    return { allowed: true, retryAfterMs: 0 };
  }

  if (record.count >= RATE_LIMIT_MAX) {
    const retryAfterMs = RATE_LIMIT_WINDOW - (now - record.windowStart);
    return { allowed: false, retryAfterMs };
  }

  record.count++;
  return { allowed: true, retryAfterMs: 0 };
}

// Build Gemini message history from conversation turns
function buildGeminiHistory(
  messages: Array<{ role: "user" | "assistant"; content: string }>
): Array<{ role: string; parts: Array<{ text: string }> }> {
  // Only take the last MAX_HISTORY_TURNS pairs to stay within context limits
  const capped = messages.slice(-MAX_HISTORY_TURNS * 2);
  return capped.map(m => ({
    role:  m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));
}

// =============================================================================
// PIPELINE STEPS
// =============================================================================

// Step 1: Validate & analyse input
const validateInput = mlflow.trace(
  async (prompt: string): Promise<string> => {
    console.log("[Step 1] Validating input...");

    if (!prompt || prompt.trim().length === 0) {
      throw new Error("Prompt cannot be empty");
    }
    if (prompt.trim().length > MAX_PROMPT_LENGTH) {
      throw new Error(`Prompt too long -- maximum ${MAX_PROMPT_LENGTH} characters`);
    }

    const cleaned  = prompt.trim();
    const language = detectLanguage(cleaned);
    const question = isQuestion(cleaned);

    const span = mlflow.getCurrentActiveSpan();
    if (span) {
      span.setAttribute("input.char_count",  cleaned.length);
      span.setAttribute("input.word_count",  cleaned.trim().split(/\s+/).length);
      span.setAttribute("input.language",    language);
      span.setAttribute("input.is_question", question);
    }

    console.log(`[Step 1] Valid -- length=${cleaned.length} | language=${language} | isQuestion=${question}`);
    return cleaned;
  },
  { name: "validate_input", spanType: mlflow.SpanType.CHAIN }
);

// Step 2: Enrich prompt with system context
const enrichPrompt = mlflow.trace(
  async (prompt: string): Promise<string> => {
    console.log("[Step 2] Enriching prompt...");
    const enriched = `${SYSTEM_PROMPT}\n\nUser question: ${prompt}`;

    const span = mlflow.getCurrentActiveSpan();
    if (span) {
      span.setAttribute("enriched.length_chars",       enriched.length);
      span.setAttribute("enriched.has_system_context",  true);
      span.setAttribute("prompt.version",               promptInfo.version);
      span.setAttribute("prompt.commit_message",        promptInfo.commitMessage);
      span.setAttribute("prompt.name",                  PROMPT_NAME);
    }

    console.log(`[Step 2] Enriched -- total length: ${enriched.length} chars`);
    return enriched;
  },
  { name: "enrich_prompt", spanType: mlflow.SpanType.CHAIN }
);

// Step 3: Call Gemini with conversation history + retry logic
const callGemini = mlflow.trace(
  async (
    prompt:  string,
    history: Array<{ role: string; parts: Array<{ text: string }> }>,
  ): Promise<{
    text:       string;
    latencyMs:  number;
    costUsd:    number;
    tokens:     number;
    cached:     boolean;
  }> => {
    console.log("[Step 3] Calling Gemini API...");
    const startTime = Date.now();

    let result: any;
    let retryCount = 0;

    // Retry with exponential backoff for transient errors (429, 503)
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const model = client.getGenerativeModel({ model: MODEL });

        // Start a chat session with history for multi-turn context
        const chat = model.startChat({ history });
        result     = await chat.sendMessage(prompt);
        retryCount = attempt - 1;
        break;
      } catch (err: any) {
        const isTransient = err?.status === 429 || err?.status === 503;
        if (!isTransient || attempt === 3) throw err;
        const backoffMs = attempt * 1000;
        console.warn(`[Step 3] Attempt ${attempt} failed (${err.status}) -- retrying in ${backoffMs}ms`);
        await new Promise(r => setTimeout(r, backoffMs));
      }
    }

    const latencyMs = Date.now() - startTime;
    const text      = result.response.text();
    const usage     = result.response.usageMetadata;
    const candidate = result.response.candidates?.[0];
    const raw       = result.response as any;

    // Tokens
    const inputTokens    = usage?.promptTokenCount     ?? 0;
    const outputTokens   = usage?.candidatesTokenCount ?? 0;
    const totalTokens    = usage?.totalTokenCount      ?? 0;
    const thinkingTokens = (usage as any)?.thoughtsTokenCount    ?? 0;
    const cachedTokens   = (usage as any)?.cachedContentTokenCount ?? 0;

    // Cost
    const inputCostUsd  = (inputTokens  / 1_000_000) * PRICE_INPUT_PER_M;
    const outputCostUsd = (outputTokens / 1_000_000) * PRICE_OUTPUT_PER_M;
    const totalCostUsd  = inputCostUsd + outputCostUsd;

    // Performance
    const tokensPerSec = latencyMs > 0
      ? Math.round(outputTokens / (latencyMs / 1000))
      : 0;

    // Safety
    const safetyRatings = candidate?.safetyRatings ?? [];
    const safetyBlocked = candidate?.finishReason === "SAFETY";
    const safetyJson    = JSON.stringify(
      safetyRatings.map((r: any) => ({ category: r.category, probability: r.probability }))
    );

    // Cache
    const cacheHit = cachedTokens > 0;

    const span = mlflow.getCurrentActiveSpan();
    if (span) {
      span.setAttribute("llm.model",             MODEL);
      span.setAttribute("llm.model_version",     raw?.modelVersion ?? MODEL);
      span.setAttribute("llm.provider",          "google");
      span.setAttribute("llm.finish_reason",     candidate?.finishReason ?? "UNKNOWN");
      span.setAttribute("llm.tokens.input",      inputTokens);
      span.setAttribute("llm.tokens.output",     outputTokens);
      span.setAttribute("llm.tokens.thinking",   thinkingTokens);
      span.setAttribute("llm.tokens.total",      totalTokens);
      span.setAttribute("llm.tokens.cached",     cachedTokens);
      span.setAttribute("llm.cost.input_usd",    parseFloat(inputCostUsd.toFixed(8)));
      span.setAttribute("llm.cost.output_usd",   parseFloat(outputCostUsd.toFixed(8)));
      span.setAttribute("llm.cost.total_usd",    parseFloat(totalCostUsd.toFixed(8)));
      span.setAttribute("llm.latency_ms",        latencyMs);
      span.setAttribute("llm.tokens_per_sec",    tokensPerSec);
      span.setAttribute("llm.retry_count",       retryCount);
      span.setAttribute("llm.cache_hit",         cacheHit);
      span.setAttribute("llm.safety_ratings",    safetyJson);
      span.setAttribute("llm.safety_blocked",    safetyBlocked);
      span.setAttribute("llm.history_turns",     history.length);
    }

    console.log(`[Step 3] Done -- tokens=${totalTokens} | cost=$${totalCostUsd.toFixed(8)} | latency=${latencyMs}ms | retries=${retryCount} | cacheHit=${cacheHit} | safetyBlocked=${safetyBlocked}`);

    return {
      text,
      latencyMs,
      costUsd:  totalCostUsd,
      tokens:   totalTokens,
      cached:   cacheHit,
    };
  },
  { name: "call_gemini", spanType: mlflow.SpanType.LLM }
);

// Step 4: Post-process response
const postProcess = mlflow.trace(
  async (prompt: string, text: string): Promise<string> => {
    console.log("[Step 4] Post-processing response...");

    const cleaned      = text.trim().replace(/\n{3,}/g, "\n\n");
    const wordCount    = cleaned.trim().split(/\s+/).length;
    const lineCount    = cleaned.split("\n").length;
    const hasCodeBlock = cleaned.includes("```");
    const readingEase  = fleschReadingEase(cleaned);
    const promptLang   = detectLanguage(prompt);
    const responseLang = detectLanguage(cleaned);
    const langMatch    = promptLang === responseLang;

    const span = mlflow.getCurrentActiveSpan();
    if (span) {
      span.setAttribute("response.word_count",     wordCount);
      span.setAttribute("response.line_count",     lineCount);
      span.setAttribute("response.length_chars",   cleaned.length);
      span.setAttribute("response.has_code",       hasCodeBlock);
      span.setAttribute("response.reading_ease",   parseFloat(readingEase.toFixed(2)));
      span.setAttribute("response.language",       responseLang);
      span.setAttribute("response.language_match", langMatch);
    }

    console.log(`[Step 4] Done -- words=${wordCount} | lines=${lineCount} | hasCode=${hasCodeBlock} | readingEase=${readingEase.toFixed(1)} | langMatch=${langMatch}`);
    return cleaned;
  },
  { name: "post_process", spanType: mlflow.SpanType.CHAIN }
);

// =============================================================================
// PARENT PIPELINE
// =============================================================================

const pipeline = mlflow.trace(
  async (
    prompt:    string,
    userId:    string,
    sessionId: string,
    messages:  Array<{ role: "user" | "assistant"; content: string }>,
  ): Promise<{
    text:      string;
    traceId:   string;
    latencyMs: number;
    costUsd:   number;
    tokens:    number;
    cached:    boolean;
    turn:      number;
  }> => {
    console.log(`\n[Pipeline] Starting | user=${userId} | session=${sessionId}`);

    // Session turn tracking
    const turn        = (sessionTurnMap.get(sessionId) ?? 0) + 1;
    sessionTurnMap.set(sessionId, turn);

    // User returning tracking
    const isReturning = seenUsers.has(userId);
    seenUsers.add(userId);

    await mlflow.updateCurrentTrace({
      clientRequestId: `req-${Date.now()}`,
      metadata: {
        "mlflow.trace.user":    userId,
        "mlflow.trace.session": sessionId,
        "mlflow.source.name":   "index.ts",
      },
      tags: {
        "app.version":          APP_VERSION,
        "app.environment":      ENVIRONMENT,
        "llm.model":            MODEL,
        "session.turn":         String(turn),
        "user.is_returning":    String(isReturning),
        "prompt.name":          PROMPT_NAME,
        "prompt.version":       String(promptInfo.version),
        "prompt.commit":        promptInfo.commitMessage,
      },
    });

    const traceId = mlflow.getCurrentActiveSpan()?.traceId ?? "";
    if (!traceId) {
      console.warn("[Pipeline] Could not capture traceId -- feedback won't work for this trace");
    }

    console.log(`[Pipeline] turn=${turn} | returning=${isReturning} | historyMsgs=${messages.length}`);

    try {
      const validated   = await validateInput(prompt);
      const enriched    = await enrichPrompt(validated);
      const history     = buildGeminiHistory(messages);
      const geminiResult = await callGemini(enriched, history);
      const final       = await postProcess(validated, geminiResult.text);

      console.log("\n[Pipeline] Response:");
      console.log("-".repeat(60));
      console.log(final);
      console.log("-".repeat(60));
      console.log(`[Pipeline] Complete | traceId=${traceId}`);

      return {
        text:      final,
        traceId,
        latencyMs: geminiResult.latencyMs,
        costUsd:   geminiResult.costUsd,
        tokens:    geminiResult.tokens,
        cached:    geminiResult.cached,
        turn,
      };

    } catch (err: any) {
      // Record error on the pipeline span so MLflow shows it in the trace
      const span = mlflow.getCurrentActiveSpan();
      if (span) {
        span.setAttribute("error.type",        err.constructor?.name ?? "Error");
        span.setAttribute("error.message",     err.message ?? "Unknown error");
        span.setAttribute("error.http_status", String(err?.status ?? err?.httpStatus ?? ""));
      }
      throw err;
    }
  },
  { name: "pipeline", spanType: mlflow.SpanType.CHAIN }
);

// =============================================================================
// FEEDBACK HELPER
// =============================================================================

async function logFeedback(
  traceId:   string,
  name:      string,
  value:     string,
  rationale: string,
  userId:    string,
): Promise<void> {
  const url  = `${TRACKING_URI}/api/3.0/mlflow/traces/${traceId}/assessments`;
  const body = {
    assessment: {
      trace_id: traceId,
      name,
      feedback: { value },
      rationale,
      source: {
        source_type: "HUMAN",
        source_id:   userId,
      },
    },
  };

  console.log(`[Feedback] POST -> ${url}`);

  const res = await fetch(url, {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    console.error(`[Feedback] MLflow ${res.status}: ${errText}`);
    throw new Error(`MLflow feedback API error (${res.status}): ${errText}`);
  }

  console.log(`[Feedback] Logged: ${name}=${value} on trace ${traceId}`);
}

// =============================================================================
// HEALTH CHECK HELPERS
// =============================================================================

async function checkMlflowReachable(): Promise<boolean> {
  try {
    const res = await fetch(
      `${TRACKING_URI}/api/2.0/mlflow/experiments/get?experiment_id=${EXPERIMENT_ID}`,
      { signal: AbortSignal.timeout(2000) }
    );
    return res.ok;
  } catch {
    return false;
  }
}

async function checkGeminiReachable(): Promise<boolean> {
  try {
    const model  = client.getGenerativeModel({ model: MODEL });
    const result = await model.generateContent("ping");
    return !!result.response.text();
  } catch {
    return false;
  }
}

// =============================================================================
// EXPRESS APP
// =============================================================================

const app = express();

// CORS -- allow UI origin, configurable via CORS_ORIGIN env var
app.use(cors({
  origin:  CORS_ORIGIN,
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type"],
}));

app.use(express.json({ limit: "1mb" }));

// Request logging middleware
app.use((req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  res.on("finish", () => {
    console.log(`[HTTP] ${req.method} ${req.path} -> ${res.statusCode} (${Date.now() - start}ms)`);
  });
  next();
});

// =============================================================================
// GET /health
// Deep health check -- tests MLflow and Gemini connectivity
// =============================================================================

app.get("/health", async (_req: Request, res: Response) => {
  const [mlflowOk, geminiOk] = await Promise.all([
    checkMlflowReachable(),
    checkGeminiReachable(),
  ]);

  const status = mlflowOk && geminiOk ? "ok" : "degraded";

  res.status(status === "ok" ? 200 : 207).json({
    status,
    uptime_seconds:   Math.floor((Date.now() - SERVER_START_TIME) / 1000),
    model:            MODEL,
    environment:      ENVIRONMENT,
    app_version:      APP_VERSION,
    prompt_version:   activeVersion,
    mlflow_reachable: mlflowOk,
    gemini_reachable: geminiOk,
    mlflow_uri:       TRACKING_URI,
    counters: {
      total_requests:  totalRequests,
      total_errors:    totalErrors,
      active_sessions: sessionTurnMap.size,
      unique_users:    seenUsers.size,
    },
  });
});

// =============================================================================
// POST /generate
// Body: {
//   prompt:   string,                              required
//   userId:   string,                              optional, defaults to "anonymous"
//   sessionId: string,                             optional, defaults to generated
//   messages: { role, content }[],                 optional, conversation history
// }
// =============================================================================

app.post("/generate", async (req: Request, res: Response) => {
  const {
    prompt,
    userId    = "anonymous",
    sessionId = `session-${Date.now()}`,
    messages  = [],
  } = req.body;

  // Validate prompt
  if (!prompt || typeof prompt !== "string") {
    res.status(400).json({ error: "Request body must contain a 'prompt' string." });
    return;
  }

  if (prompt.trim().length > MAX_PROMPT_LENGTH) {
    res.status(400).json({
      error: `Prompt too long. Maximum is ${MAX_PROMPT_LENGTH} characters.`,
    });
    return;
  }

  // Validate messages history shape
  if (!Array.isArray(messages)) {
    res.status(400).json({ error: "'messages' must be an array." });
    return;
  }

  // Rate limiting
  const rateCheck = checkRateLimit(userId);
  if (!rateCheck.allowed) {
    const retryAfterSec = Math.ceil(rateCheck.retryAfterMs / 1000);
    res.status(429)
      .set("Retry-After", String(retryAfterSec))
      .json({
        error: `Rate limit exceeded. Try again in ${retryAfterSec} seconds.`,
        retry_after_seconds: retryAfterSec,
      });
    return;
  }

  console.log(`\n[Request] POST /generate | user=${userId} | session=${sessionId} | prompt="${prompt}" | history=${messages.length} msgs`);

  totalRequests++;

  try {
    const result = await pipeline(prompt.trim(), userId, sessionId, messages);

    res.json({
      success:   true,
      traceId:   result.traceId,
      model:     MODEL,
      userId,
      sessionId,
      prompt:    prompt.trim(),
      response:  result.text,
      meta: {
        latency_ms:  result.latencyMs,
        tokens:      result.tokens,
        cost_usd:    parseFloat(result.costUsd.toFixed(8)),
        turn_number: result.turn,
        cached:      result.cached,
      },
    });

  } catch (err: any) {
    totalErrors++;
    const status  = err?.status ?? err?.httpStatus;
    const message = err?.message ?? "Unknown error";
    console.error(`[Error] status=${status} | ${message}`);

    if      (status === 429) res.status(429).json({ error: "Gemini quota exceeded. Try again later." });
    else if (status === 403) res.status(403).json({ error: "Gemini access denied. Check your API key." });
    else if (message.includes("too long") || message.includes("too short") || message.includes("empty")) {
      res.status(400).json({ error: message });
    }
    else res.status(500).json({ error: message });
  }
});

// =============================================================================
// POST /feedback
// Body: {
//   traceId:  string,          required
//   rating:   0 | 1,           required  (0 = thumbs down, 1 = thumbs up)
//   category: string,          optional  (wrong | harmful | incomplete | off-topic)
//   comment:  string,          optional  (free text, only if user volunteers)
//   userId:   string,          optional
// }
// =============================================================================

app.post("/feedback", async (req: Request, res: Response) => {
  const { traceId, rating, category, comment, userId = "anonymous" } = req.body;

  // Validate required fields
  if (!traceId || typeof traceId !== "string") {
    res.status(400).json({ error: "'traceId' is required." });
    return;
  }
  if (rating === undefined || (rating !== 0 && rating !== 1)) {
    res.status(400).json({ error: "'rating' must be 0 (thumbs down) or 1 (thumbs up)." });
    return;
  }

  // Validate optional category
  if (category && !VALID_CATEGORIES.has(category)) {
    res.status(400).json({
      error: `'category' must be one of: ${[...VALID_CATEGORIES].join(", ")}`,
    });
    return;
  }

  console.log(`\n[Request] POST /feedback | traceId=${traceId} | rating=${rating} | category=${category ?? "none"} | user=${userId}`);

  try {
    // Always log the thumb rating
    const ratingLabel    = rating === 1 ? "thumbs_up" : "thumbs_down";
    const ratingRationale = category
      ? `User rated ${ratingLabel}. Category: ${category}`
      : `User rated ${ratingLabel}`;

    await logFeedback(traceId, "user_rating", ratingLabel, ratingRationale, userId);

    // Log structured category if provided (only on thumbs down typically)
    if (category) {
      await logFeedback(traceId, "feedback_category", category, `User selected category: ${category}`, userId);
    }

    // Log free text comment if provided
    if (comment && typeof comment === "string" && comment.trim().length > 0) {
      await logFeedback(traceId, "user_comment", comment.trim(), comment.trim(), userId);
    }

    res.json({
      success:  true,
      traceId,
      rating:   ratingLabel,
      category: category ?? null,
      comment:  comment  ?? null,
      userId,
      message:  `Feedback logged. View at ${TRACKING_URI}`,
    });

  } catch (err: any) {
    console.error(`[Feedback Error] ${err?.message ?? err}`);
    res.status(500).json({ error: err?.message ?? "Failed to log feedback" });
  }
});

// =============================================================================
// POST /session/new
// Called by UI when user clicks "New Chat"
// Resets the turn counter for the given sessionId
// Body: { sessionId: string, userId: string }
// =============================================================================

app.post("/session/new", (req: Request, res: Response) => {
  const { sessionId, userId = "anonymous" } = req.body;

  if (!sessionId || typeof sessionId !== "string") {
    res.status(400).json({ error: "'sessionId' is required." });
    return;
  }

  // Clear turn counter for old session
  sessionTurnMap.delete(sessionId);

  // Generate a new sessionId for the client to use going forward
  const newSessionId = `session-${userId.slice(0, 8)}-${Date.now()}`;

  console.log(`[Session] New session created | user=${userId} | oldSession=${sessionId} | newSession=${newSessionId}`);

  res.json({
    success:        true,
    new_session_id: newSessionId,
    message:        "New session started. Use new_session_id for subsequent requests.",
  });
});

// =============================================================================
// GET /session/:sessionId
// Returns current state of a session -- useful for UI to restore state
// =============================================================================

app.get("/session/:sessionId", (req: Request, res: Response) => {
  const sessionId = req.params.sessionId as string;
  const turns = sessionTurnMap.get(sessionId) ?? 0;

  res.json({
    session_id: sessionId,
    turn_count: turns,
    active:     turns > 0,
  });
});

// 404 handler
app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: "Route not found" });
});

// =============================================================================
// Start server
// =============================================================================

app.listen(PORT, () => {
  console.log(`\n[Server] Running at http://localhost:${PORT}`);
  console.log(`[Server] GET  http://localhost:${PORT}/health`);
  console.log(`[Server] POST http://localhost:${PORT}/generate`);
  console.log(`[Server] POST http://localhost:${PORT}/feedback`);
  console.log(`[Server] POST http://localhost:${PORT}/session/new`);
  console.log(`[Server] GET  http://localhost:${PORT}/session/:sessionId`);
  console.log(`[Server] CORS origin: ${CORS_ORIGIN}`);
  console.log(`[Server] Environment: ${ENVIRONMENT}\n`);
});