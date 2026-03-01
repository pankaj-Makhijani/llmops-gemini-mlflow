/**
 * seed-prompts.ts
 *
 * Registers two versions of the system prompt in MLflow Prompt Registry
 * using the REST API directly (no Python required).
 *
 * MLflow Prompt Registry internally uses the Model Registry with a special
 * tag `mlflow.prompt.is_prompt=true` to distinguish prompts from models.
 *
 * Run once:
 *   npm run seed-prompts
 *
 * What it does:
 *   1. Creates a registered model named "llmops-chat-system-prompt"
 *   2. Tags it as a prompt (mlflow.prompt.is_prompt=true)
 *   3. Creates version 1 (minimal prompt)
 *   4. Creates version 2 (structured, higher quality prompt)
 *   5. Sets alias "production" → version 1 (backend will load this)
 *
 * To switch to v2:
 *   - Open MLflow UI → Models tab → llmops-chat-system-prompt
 *   - Click version 2 → Add alias → "production"
 *   - Restart backend → new prompt active
 */

import "dotenv/config";

const TRACKING_URI  = process.env.MLFLOW_TRACKING_URI ?? "http://localhost:5000";
const PROMPT_NAME   = "llmops-chat-system-prompt";
const HEADERS       = { "Content-Type": "application/json" };

// =============================================================================
// Prompt versions
// =============================================================================

const PROMPT_V1 = `You are a helpful assistant. Be concise and clear.`;

const PROMPT_V2 = `You are an expert AI assistant specialising in MLOps, LLMs, and machine learning.

Guidelines:
- Always structure your response with bullet points or numbered lists where applicable
- Begin with a one-sentence direct answer, then elaborate
- Use simple language — avoid unexplained jargon
- Keep responses under 200 words unless the topic requires more detail
- If you are unsure, say so rather than guessing`;

// =============================================================================
// REST helpers
// =============================================================================

async function api(method: string, path: string, body?: object): Promise<any> {
  const url = `${TRACKING_URI}/api/2.0/mlflow/${path}`;
  const res  = await fetch(url, {
    method,
    headers: HEADERS,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    // 409 = already exists -- treat as OK for idempotency
    if (res.status === 409) return { already_exists: true };
    throw new Error(`[${method} ${path}] HTTP ${res.status}: ${text}`);
  }
  return text ? JSON.parse(text) : {};
}

// =============================================================================
// Step 1 -- Create the registered model (prompt container)
// =============================================================================

async function createPromptModel(): Promise<void> {
  console.log(`\n[1] Creating registered model "${PROMPT_NAME}"...`);

  const res = await api("POST", "registered-models/create", {
    name:        PROMPT_NAME,
    description: "System prompt for llmops-chat. Versioned via MLflow Prompt Registry.",
    tags: [
      // This tag is what MLflow uses internally to mark it as a prompt
      { key: "mlflow.prompt.is_prompt",  value: "true" },
      { key: "task",                     value: "system-prompt" },
      { key: "app",                      value: "llmops-chat" },
    ],
  });

  if (res.already_exists) {
    console.log(`   ↳ Already exists -- skipping creation`);
  } else {
    console.log(`   ↳ Created: ${res.registered_model?.name}`);
  }
}

// =============================================================================
// Step 2 -- Create a prompt version
// =============================================================================

async function createPromptVersion(
  template:      string,
  commitMessage: string,
  versionTags:   Array<{ key: string; value: string }>,
): Promise<number> {
  console.log(`\n[2] Creating version: "${commitMessage}"...`);

  // MLflow model versions need a source -- for prompts we use a dummy URI
  const res = await api("POST", "model-versions/create", {
    name:        PROMPT_NAME,
    source:      `prompt://${PROMPT_NAME}`,
    description: commitMessage,
    tags: [
      // Store prompt text as a tag (same as Python SDK does internally)
      { key: "mlflow.prompt.template",      value: template },
      { key: "mlflow.prompt.commit_message", value: commitMessage },
      { key: "mlflow.prompt.is_prompt",     value: "true" },
      ...versionTags,
    ],
  });

  const version = Number(res.model_version?.version ?? 0);
  console.log(`   ↳ Created version ${version}`);
  return version;
}

// =============================================================================
// Step 3 -- Set alias (e.g. "production" → version N)
// =============================================================================

async function setAlias(alias: string, version: number): Promise<void> {
  console.log(`\n[3] Setting alias "${alias}" → version ${version}...`);

  await api("POST", "registered-models/alias", {
    name:    PROMPT_NAME,
    alias,
    version: String(version),
  });

  console.log(`   ↳ Alias "${alias}" now points to version ${version}`);
}

// =============================================================================
// Main
// =============================================================================

async function main(): Promise<void> {
  console.log("=".repeat(60));
  console.log(" MLflow Prompt Registry -- Seed Script");
  console.log(`  Tracking URI : ${TRACKING_URI}`);
  console.log(`  Prompt name  : ${PROMPT_NAME}`);
  console.log("=".repeat(60));

  // 1. Create the model container
  await createPromptModel();

  // 2. Register v1
  const v1 = await createPromptVersion(
    PROMPT_V1,
    "v1: Minimal prompt -- concise and clear",
    [
      { key: "quality_target", value: "baseline" },
      { key: "author",         value: "llmops-demo" },
    ],
  );

  // 3. Register v2
  const v2 = await createPromptVersion(
    PROMPT_V2,
    "v2: Structured prompt -- bullet points, 200-word limit, jargon-free",
    [
      { key: "quality_target",  value: "improved" },
      { key: "author",          value: "llmops-demo" },
      { key: "changes",         value: "Added structure, word limit, anti-hallucination guideline" },
    ],
  );

  // 4. Set production alias to v1 (deliberate -- we demo improvement to v2)
  await setAlias("production", v1);

  console.log("\n" + "=".repeat(60));
  console.log(" Done! Prompts registered in MLflow.");
  console.log("");
  console.log(" Next steps:");
  console.log("   1. Open MLflow UI → Models tab → llmops-chat-system-prompt");
  console.log("   2. You will see v1 (production) and v2");
  console.log("   3. Start the backend -- it will load the 'production' prompt");
  console.log("   4. Chat, run eval -- see scores");
  console.log("   5. In MLflow UI: set 'production' alias to v2");
  console.log("   6. Restart backend -- now uses v2 prompt");
  console.log("   7. Chat again, run eval -- compare scores");
  console.log("=".repeat(60));
}

main().catch((err) => {
  console.error("\n[FATAL]", err.message);
  process.exit(1);
});