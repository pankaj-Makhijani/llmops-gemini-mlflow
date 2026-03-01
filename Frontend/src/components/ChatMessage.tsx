import { type ChatMessage as ChatMessageType, type FeedbackCategory } from "../hooks/useChat";
import { CategoryPicker } from "./CategoryPicker";
import { renderMarkdown } from "../lib/markdown";

interface ChatMessageProps {
  message:           ChatMessageType;
  userInitial:       string;
  onThumbsUp:        (id: string, traceId: string) => void;
  onThumbsDown:      (id: string) => void;
  onCategorySelect:  (id: string, traceId: string, cat: FeedbackCategory) => void;
  onCategoryDismiss: (id: string) => void;
}

export function ChatMessageBubble({
  message,
  userInitial,
  onThumbsUp,
  onThumbsDown,
  onCategorySelect,
  onCategoryDismiss,
}: ChatMessageProps) {
  const isAssistant = message.role === "assistant";

  return (
    <div className={`message-row ${isAssistant ? "message-row--assistant" : "message-row--user"}`}>

      {/* Avatar */}
      <div className={`message-avatar ${isAssistant ? "message-avatar--assistant" : "message-avatar--user"}`}>
        {isAssistant ? (
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
            <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"
              stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        ) : (
          userInitial
        )}
      </div>

      <div className="message-content-wrap">

        {/* Bubble */}
        <div className={`message-bubble ${isAssistant ? "message-bubble--assistant" : "message-bubble--user"}`}>
          {isAssistant ? (
            // Render markdown for assistant responses
            <div
              className="message-md"
              dangerouslySetInnerHTML={{ __html: renderMarkdown(message.content) }}
            />
          ) : (
            // User messages are plain text
            <p className="message-text">{message.content}</p>
          )}
        </div>

        {/* Feedback -- only on assistant messages with a traceId */}
        {isAssistant && message.traceId && (
          <div className="message-feedback">
            <button
              className={`feedback-btn ${message.feedback === "up" ? "feedback-btn--active-up" : ""}`}
              onClick={() => message.feedback === "none" && onThumbsUp(message.id, message.traceId!)}
              disabled={message.feedback !== "none"}
              title="Good response"
              aria-label="Thumbs up"
            >
              <ThumbsUpIcon />
            </button>
            <button
              className={`feedback-btn ${message.feedback === "down" ? "feedback-btn--active-down" : ""}`}
              onClick={() => message.feedback === "none" && onThumbsDown(message.id)}
              disabled={message.feedback !== "none"}
              title="Bad response"
              aria-label="Thumbs down"
            >
              <ThumbsDownIcon />
            </button>
          </div>
        )}

        {/* Category picker after thumbs down */}
        {isAssistant && message.showCategoryPicker && message.traceId && (
          <CategoryPicker
            onSelect={cat  => onCategorySelect(message.id, message.traceId!, cat)}
            onDismiss={() => onCategoryDismiss(message.id)}
          />
        )}

      </div>
    </div>
  );
}

function ThumbsUpIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
      <path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3H14z"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
      <path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
}

function ThumbsDownIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
      <path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3H10z"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
      <path d="M17 2h2.67A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.33 2H17"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
}