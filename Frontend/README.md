# LLMOps Chat UI

React + Vite frontend for the LLMOps demo. Connects to the Express backend at `http://localhost:3000`.

## Setup

```bash
npm install
npm run dev
```

Open http://localhost:5173

## Requirements

Express backend must be running at http://localhost:3000 before starting the UI.

## Features

- Name-based onboarding (persisted in localStorage)
- Multi-turn conversation with session tracking
- Thumbs up / thumbs down feedback per message
- Category picker on thumbs down (wrong / harmful / incomplete / off-topic)
- New Chat button resets session
- All conversations traced in MLflow automatically
