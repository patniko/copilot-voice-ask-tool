# Copilot Voice Ask

A minimal Electron tray app that enables voice conversations between GitHub Copilot CLI coding agents and users, powered by Eleven Labs conversational AI.

## How It Works

1. The app runs as a tray icon and listens on `http://127.0.0.1:19741`
2. The MCP server (`mcp-server.js`) exposes a `voice_call` tool to the Copilot CLI
3. When an agent calls the tool, the app shows an incoming call notification
4. Accept the call to start a voice conversation via Eleven Labs
5. The call summary and transcript are returned to the agent

## Setup

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Eleven Labs

Copy `.env.example` to `.env` and fill in your API credentials:

```bash
cp .env.example .env
```

### 3. Build the App

```bash
npm run build:mac        # Build (no installer)
npm run build:installer  # Build with installer
```

### 4. Register the MCP Tool

Add to your `~/.copilot/mcp-config.json`:

```json
{
  "mcpServers": {
    "copilot-voice-ask": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/copilot-voice-ask-tool/mcp-server.js"],
      "tools": ["*"]
    }
  }
}
```

### 5. Optional: CLI Hook

Copy the `hooks/` folder to your repository's `.github/hooks/` to automatically intercept `ask_user` calls with voice calls.

## Development

```bash
npm run dev          # Run in development mode
npm run test:call    # Test a simulated call
```

## Architecture

- **Tray App** — Electron app running in the system tray
- **Express API** — HTTP server on port 19741 for incoming call requests
- **MCP Server** — stdio-based MCP protocol server for Copilot CLI integration
- **Eleven Labs** — WebSocket-based conversational AI for real-time voice
- **Call History** — SQLite database for storing past calls
