import { useState, type FormEvent } from "react";

interface OnboardingProps {
  onComplete: (name: string) => void;
}

export function Onboarding({ onComplete }: OnboardingProps) {
  const [name,  setName]  = useState("");
  const [error, setError] = useState("");

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setError("Please enter at least 2 characters.");
      return;
    }
    onComplete(trimmed);
  }

  return (
    <div className="onboarding-overlay">
      <div className="onboarding-card">
        <div className="onboarding-badge">LLMOps Demo</div>
        <h1 className="onboarding-title">Welcome back.</h1>
        <p className="onboarding-sub">
          Enter your name to get started. Your identity is saved locally
          and attached to every MLflow trace.
        </p>
        <form onSubmit={handleSubmit}>
          <div className="onboarding-label">Your name</div>
          <input
            type="text"
            value={name}
            onChange={e => { setName(e.target.value); setError(""); }}
            placeholder="e.g. Pankaj"
            className="onboarding-input"
            autoFocus
            maxLength={40}
          />
          {error && <p className="onboarding-error">{error}</p>}
          <button
            type="submit"
            className="onboarding-btn"
            disabled={name.trim().length < 2}
          >
            Start chatting →
          </button>
        </form>
      </div>
    </div>
  );
}