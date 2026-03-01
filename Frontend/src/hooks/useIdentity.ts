import { useState, useCallback } from "react";
import { createNewSession } from "../lib/api";

const USER_KEY    = "llmops_user_id";
const NAME_KEY    = "llmops_user_name";
const SESSION_KEY = "llmops_session_id";

function generateId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

export function useIdentity() {

  // userId is generated ONCE and never changes — stable across sessions
  // This is the ID that appears in every MLflow trace
  const [userId] = useState<string>(() => {
    const existing = localStorage.getItem(USER_KEY);
    if (existing) return existing;
    const id = generateId("user");
    localStorage.setItem(USER_KEY, id);
    return id;
  });

  // userName is display-only — stored separately, never affects userId
  const [userName, setUserName] = useState<string>(
    () => localStorage.getItem(NAME_KEY) ?? ""
  );

  // sessionId lives in sessionStorage — survives refresh, resets on tab close
  const [sessionId, setSessionId] = useState<string>(() => {
    const existing = sessionStorage.getItem(SESSION_KEY);
    if (existing) return existing;
    const id = generateId("session");
    sessionStorage.setItem(SESSION_KEY, id);
    return id;
  });

  // Save display name only — userId is NOT touched
  const saveName = useCallback((name: string) => {
    localStorage.setItem(NAME_KEY, name.trim());
    setUserName(name.trim());
  }, []);

  // Reset session when user clicks "New Chat"
  const resetSession = useCallback(async (currentUserId: string) => {
    try {
      const res        = await createNewSession(currentUserId, sessionId);
      const newSession = res.new_session_id;
      sessionStorage.setItem(SESSION_KEY, newSession);
      setSessionId(newSession);
      return newSession;
    } catch {
      const newSession = generateId("session");
      sessionStorage.setItem(SESSION_KEY, newSession);
      setSessionId(newSession);
      return newSession;
    }
  }, [sessionId]);

  // Clear everything — "switch user"
  const clearIdentity = useCallback(() => {
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(NAME_KEY);
    sessionStorage.removeItem(SESSION_KEY);
    window.location.reload();
  }, []);

  const isOnboarded = userName.trim().length > 0;

  return {
    userId,
    userName,
    sessionId,
    isOnboarded,
    saveName,
    resetSession,
    clearIdentity,
  };
}