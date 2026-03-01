export function TypingIndicator() {
  return (
    <div className="message-row message-row--assistant">
      <div className="message-avatar message-avatar--assistant">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
          <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </div>
      <div className="message-content-wrap">
        <div className="message-bubble message-bubble--assistant typing-bubble">
          <span className="typing-dot" />
          <span className="typing-dot" />
          <span className="typing-dot" />
        </div>
      </div>
    </div>
  );
}