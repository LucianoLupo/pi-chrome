# Pi Chrome

Control your browser with Pi AI agent. 100% local — your models, your data.

## Architecture

```
Chrome Extension (popup) ←WebSocket→ Bridge Server ←RPC stdin/stdout→ Pi Agent
      ↕
  Content Script
  (reads pages, clicks, types)
```

## Setup

### 1. Start the bridge server

```bash
cd server
npm install
npm start
```

### 2. Load the Chrome extension

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked**
4. Select the `extension/` directory

### 3. Use it

Click the π icon in Chrome toolbar → chat with Pi or use quick actions.

## Quick Actions

- **📄 Summarize** — Summarize the current page
- **🔍 Extract** — Extract key info (names, dates, links)
- **❓ Ask page** — Load page context, then ask follow-up questions

## Requirements

- [Pi](https://github.com/badlogic/pi-mono) installed and configured with an API key
- Node.js 18+
- Chrome/Chromium
