import { useState, useRef, useCallback, useEffect } from "react";
import { generate, sendFeedback, type Message } from "../lib/api";

export type FeedbackState    = "none" | "up" | "down";
export type FeedbackCategory = "wrong" | "harmful" | "incomplete" | "off-topic";

export interface ChatMessage {
  id:       string;
  role:     "user" | "assistant";
  content:  string;
  traceId?: string;
  feedback: FeedbackState;
  showCategoryPicker: boolean;
}

// localStorage key scoped to sessionId so sessions never bleed into each other
function storageKey(sessionId: string): string {
  return `llmops_msgs_${sessionId}`;
}

function generateMsgId(): string {
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

// Serialize for storage -- strip showCategoryPicker (UI-only, always false on restore)
function serializeMessages(msgs: ChatMessage[]): string {
  return JSON.stringify(
    msgs.map(m => ({
      id:       m.id,
      role:     m.role,
      content:  m.content,
      traceId:  m.traceId,
      feedback: m.feedback,
    }))
  );
}

function deserializeMessages(raw: string): ChatMessage[] {
  try {
    const parsed = JSON.parse(raw) as Omit<ChatMessage, "showCategoryPicker">[];
    return parsed.map(m => ({ ...m, showCategoryPicker: false }));
  } catch {
    return [];
  }
}

export function useChat(userId: string, sessionId: string) {

  // Restore messages from localStorage on mount -- survives page refresh
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try {
      const saved = localStorage.getItem(storageKey(sessionId));
      return saved ? deserializeMessages(saved) : [];
    } catch {
      return [];
    }
  });

  const [isLoading, setIsLoading] = useState(false);
  const [error,     setError]     = useState<string | null>(null);

  // Restore history ref from persisted messages on mount
  const historyRef = useRef<Message[]>(
    messages.map(m => ({ role: m.role, content: m.content }))
  );

  // Persist to localStorage on every message change
  useEffect(() => {
    try {
      localStorage.setItem(storageKey(sessionId), serializeMessages(messages));
    } catch {
      // localStorage full or unavailable -- fail silently
    }
  }, [messages, sessionId]);

  const sendMessage = useCallback(async (prompt: string) => {
    if (!prompt.trim() || isLoading) return;

    setError(null);

    const userMsg: ChatMessage = {
      id:       generateMsgId(),
      role:     "user",
      content:  prompt.trim(),
      feedback: "none",
      showCategoryPicker: false,
    };

    setMessages(prev => [...prev, userMsg]);
    historyRef.current = [...historyRef.current, { role: "user", content: prompt.trim() }];

    setIsLoading(true);

    try {
      // Send history before current prompt (backend appends current prompt itself)
      const data = await generate(
        prompt.trim(),
        userId,
        sessionId,
        historyRef.current.slice(0, -1),
      );

      const assistantMsg: ChatMessage = {
        id:       generateMsgId(),
        role:     "assistant",
        content:  data.response,
        traceId:  data.traceId,
        feedback: "none",
        showCategoryPicker: false,
      };

      setMessages(prev => [...prev, assistantMsg]);
      historyRef.current = [...historyRef.current, { role: "assistant", content: data.response }];

    } catch (err: any) {
      const msg = err.message ?? "Something went wrong. Please try again.";
      // Validation errors come from backend with specific messages -- mark them so UI can hide Retry
      const isValidation = msg.includes("too long") || msg.includes("empty") || msg.includes("Rate limit");
      setError(isValidation ? `validation:${msg}` : msg);
      // Remove optimistic user message on error
      setMessages(prev => prev.filter(m => m.id !== userMsg.id));
      historyRef.current = historyRef.current.slice(0, -1);
    } finally {
      setIsLoading(false);
    }
  }, [userId, sessionId, isLoading]);

  // Thumbs up -- immediate, no category needed
  const thumbsUp = useCallback(async (msgId: string, traceId: string) => {
    setMessages(prev => prev.map(m =>
      m.id === msgId ? { ...m, feedback: "up" as FeedbackState, showCategoryPicker: false } : m
    ));
    try {
      await sendFeedback({ traceId, rating: 1, userId });
    } catch {
      // Silently fail
    }
  }, [userId]);

  // Thumbs down -- show category picker first
  const thumbsDown = useCallback((msgId: string) => {
    setMessages(prev => prev.map(m =>
      m.id === msgId ? { ...m, feedback: "down" as FeedbackState, showCategoryPicker: true } : m
    ));
  }, []);

  // Category selected after thumbs down
  const submitCategory = useCallback(async (
    msgId:    string,
    traceId:  string,
    category: FeedbackCategory,
    comment?: string,
  ) => {
    setMessages(prev => prev.map(m =>
      m.id === msgId ? { ...m, showCategoryPicker: false } : m
    ));
    try {
      await sendFeedback({ traceId, rating: 0, category, comment, userId });
    } catch {
      // Silently fail
    }
  }, [userId]);

  // Dismiss category picker without selecting
  const dismissCategoryPicker = useCallback((msgId: string) => {
    setMessages(prev => prev.map(m =>
      m.id === msgId ? { ...m, showCategoryPicker: false } : m
    ));
  }, []);

  // Clear messages for new chat -- also removes localStorage entry for this session
  const clearMessages = useCallback(() => {
    setMessages([]);
    historyRef.current = [];
    setError(null);
    try {
      localStorage.removeItem(storageKey(sessionId));
    } catch {
      // fail silently
    }
  }, [sessionId]);

  return {
    messages,
    isLoading,
    error,
    sendMessage,
    thumbsUp,
    thumbsDown,
    submitCategory,
    dismissCategoryPicker,
    clearMessages,
  };
}