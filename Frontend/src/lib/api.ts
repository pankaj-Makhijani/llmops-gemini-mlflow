// All communication with the Express backend lives here.
// Change API_BASE if your server runs on a different port.

const API_BASE = import.meta.env.VITE_API_BASE ?? "http://localhost:3000";

export interface Message {
  role:    "user" | "assistant";
  content: string;
}

export interface GenerateResponse {
  success:   boolean;
  traceId:   string;
  model:     string;
  userId:    string;
  sessionId: string;
  prompt:    string;
  response:  string;
  meta: {
    latency_ms:  number;
    tokens:      number;
    cost_usd:    number;
    turn_number: number;
    cached:      boolean;
  };
}

export interface FeedbackPayload {
  traceId:  string;
  rating:   0 | 1;
  category?: string;
  comment?:  string;
  userId:    string;
}

export interface NewSessionResponse {
  success:        boolean;
  new_session_id: string;
}

// POST /generate
export async function generate(
  prompt:    string,
  userId:    string,
  sessionId: string,
  messages:  Message[],
): Promise<GenerateResponse> {
  const res = await fetch(`${API_BASE}/generate`, {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify({ prompt, userId, sessionId, messages }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Unknown error" }));
    throw new Error(err.error ?? `Server error ${res.status}`);
  }

  return res.json();
}

// POST /feedback
export async function sendFeedback(payload: FeedbackPayload): Promise<void> {
  const res = await fetch(`${API_BASE}/feedback`, {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify(payload),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Unknown error" }));
    throw new Error(err.error ?? `Feedback error ${res.status}`);
  }
}

// POST /session/new
export async function createNewSession(
  userId:    string,
  sessionId: string,
): Promise<NewSessionResponse> {
  const res = await fetch(`${API_BASE}/session/new`, {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify({ userId, sessionId }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Unknown error" }));
    throw new Error(err.error ?? `Session error ${res.status}`);
  }

  return res.json();
}
