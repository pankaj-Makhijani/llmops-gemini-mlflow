import { useEffect, useRef, type FormEvent, type KeyboardEvent } from "react";
import { useState } from "react";
import { useIdentity } from "./hooks/useIdentity";
import { useChat, type FeedbackCategory } from "./hooks/useChat";
import { Onboarding } from "./components/Onboarding";
import { ChatMessageBubble } from "./components/ChatMessage";
import { TypingIndicator } from "./components/TypingIndicator";

const SUGGESTIONS = [
  "What is LLM observability?",
  "How does MLflow tracing work?",
  "What are evaluation metrics for LLMs?",
  "Explain prompt engineering",
];

export default function App() {
  const {
    userId,
    userName,
    sessionId,
    isOnboarded,
    saveName,
    resetSession,
    clearIdentity,
  } = useIdentity();

  const {
    messages,
    isLoading,
    error,
    sendMessage,
    thumbsUp,
    thumbsDown,
    submitCategory,
    dismissCategoryPicker,
    clearMessages,
  } = useChat(userId, sessionId);

  const [input, setInput] = useState("");
  const messagesEndRef    = useRef<HTMLDivElement>(null);
  const inputRef          = useRef<HTMLTextAreaElement>(null);

  const hasMessages = messages.length > 0;

  // Scroll to latest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  // Auto-resize textarea
  useEffect(() => {
    const ta = inputRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`;
  }, [input]);

  // Focus input after onboarding completes
  useEffect(() => {
    if (isOnboarded) setTimeout(() => inputRef.current?.focus(), 150);
  }, [isOnboarded]);

  async function handleNewChat() {
    clearMessages();
    await resetSession(userId);
    setInput("");
    setTimeout(() => inputRef.current?.focus(), 100);
  }

  function handleSuggestion(text: string) {
    setInput(text);
    setTimeout(() => inputRef.current?.focus(), 50);
  }

  function handleSubmit(e?: FormEvent) {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isLoading) return;
    sendMessage(trimmed);
    setInput("");
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  }

  function handleCategory(msgId: string, traceId: string, cat: FeedbackCategory) {
    submitCategory(msgId, traceId, cat);
  }

  if (!isOnboarded) return <Onboarding onComplete={saveName} />;

  const userInitial = userName.charAt(0).toUpperCase();

  // Shared input bar rendered in both states
  const InputBar = (
    <div className="input-area">
      <div className="input-box">
        <textarea
          ref={inputRef}
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={hasMessages ? "Continue the conversation..." : "Ask me anything..."}
          className="input-textarea"
          rows={1}
          disabled={isLoading}
        />
        <button
          type="button"
          className={`send-btn ${input.trim() && !isLoading ? "send-btn--active" : ""}`}
          disabled={!input.trim() || isLoading}
          onClick={() => handleSubmit()}
          aria-label="Send"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
            <path d="M22 2L11 13M22 2L15 22l-4-9-9-4 20-7z"
              stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </button>
      </div>
      <p className="input-hint">Enter to send &nbsp;·&nbsp; Shift+Enter for new line</p>
    </div>
  );

  return (
    <div className="app">

      {/* ── Header ── */}
      <header className="header">
        <div className="header-left">
          <div className="header-logo">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
              <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </div>
          <div>
            <div className="header-title">LLMOps Chat</div>
            <div className="header-subtitle">Powered by Gemini · Traced by MLflow</div>
          </div>
        </div>

        <div className="header-right">
          {/* New Chat — only when conversation exists */}
          {hasMessages && (
            <button className="header-btn" onClick={handleNewChat}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none">
                <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
              </svg>
              New chat
            </button>
          )}

          {/* User chip — display only */}
          <div className="user-chip">
            <div className="user-chip-avatar">{userInitial}</div>
            <span className="user-chip-name">{userName}</span>
          </div>

          {/* Logout — standard industry placement: rightmost, subtle red on hover */}
          <button
            className="logout-btn"
            onClick={clearIdentity}
            title="Sign out"
            aria-label="Sign out"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"
                stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
              <path d="M16 17l5-5-5-5M21 12H9"
                stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
            Sign out
          </button>
        </div>
      </header>

      {/* ── EMPTY STATE: greeting + centered input ── */}
      {!hasMessages && (
        <div className="empty-screen">
          <div className="empty-glow" />

          <div className="empty-content">
            <div className="empty-icon">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
                <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"
                  stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </div>
            <h1 className="empty-greeting">
              Hello, <span>{userName}</span>
            </h1>
            <p className="empty-sub">
              Ask anything. Every conversation is automatically
              traced and evaluated in MLflow.
            </p>
          </div>

          <div className="empty-input-wrap">
            {InputBar}
          </div>

          <div className="suggestions">
            {SUGGESTIONS.map(s => (
              <button
                key={s}
                className="suggestion-chip"
                onClick={() => handleSuggestion(s)}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── CHAT STATE: messages + bottom input ── */}
      {hasMessages && (
        <>
          <div className="chat-area">
            <div className="messages">
              {messages.map(msg => (
                <ChatMessageBubble
                  key={msg.id}
                  message={msg}
                  userInitial={userInitial}
                  onThumbsUp={thumbsUp}
                  onThumbsDown={thumbsDown}
                  onCategorySelect={handleCategory}
                  onCategoryDismiss={dismissCategoryPicker}
                />
              ))}
              {isLoading && <TypingIndicator />}
              <div ref={messagesEndRef} />
            </div>
          </div>

          <div className="bottom-input-wrap">
            {InputBar}
            {error && (() => {
              const isValidation = error.startsWith("validation:");
              const msg = isValidation ? error.replace("validation:", "") : error;
              return (
                <div className="input-error-hint">
                  <span>{msg}</span>
                  {!isValidation && (
                    <button className="error-retry" onClick={() => sendMessage(input || "")}>
                      Retry
                    </button>
                  )}
                </div>
              );
            })()}
          </div>
        </>
      )}

    </div>
  );
}