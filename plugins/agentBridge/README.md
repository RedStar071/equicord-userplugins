<p align="center">
  <h1 align="center">AgentBridge</h1>
  <p align="center">
    <strong>An Equicord userplugin that lets AI agents use Discord as you, through a local MCP server and WebMCP</strong>
  </p>
</p>

**Table of Contents**

- [AgentBridge](#agentbridge)
  - [Description](#description)
  - [Installation](#installation)
  - [Connecting an agent](#connecting-an-agent)
    - [Claude Code](#claude-code)
    - [Other MCP clients](#other-mcp-clients)
    - [WebMCP](#webmcp)
  - [Tools](#tools)
  - [Settings](#settings)
  - [Security](#security)
  - [How it works](#how-it-works)
  - [Development](#development)
  - [Support](#support)
  - [License](#license)

## Description

AgentBridge exposes your running Discord client to AI agents. The agent works
inside your real session, so it sees what you see and acts as you: reading
channels and DMs, searching, sending, replying, reacting, and editing or
deleting your own messages.

- **MCP**: a Streamable HTTP server on `127.0.0.1`, available on Discord desktop
  and Equibop. It speaks MCP `2026-07-28` (stateless, `server/discover`) and the
  legacy `2025-11-25`, `2025-06-18` and `2025-03-26` revisions with the
  `initialize` handshake, so current and older clients both connect.
- **WebMCP**: the same tools are registered with `document.modelContext` (or
  `navigator.modelContext`) when the browser exposes it, so in-browser agents
  can use them on web Discord.
- **Approvals**: every action opens a dialog in Discord before it runs.

> [!WARNING]
>
> Automating a user account breaks Discord's Terms of Service and can get the
> account banned. Equicord does not accept plugins like this one, so it is meant
> to stay a private userplugin. Use it at your own risk.

## Installation

You need a source build of Equicord. If you don't have one yet, follow the
[Equicord README](https://github.com/Equicord/Equicord#installing--uninstalling)
first.

1. Download `agentBridge.zip` from the latest `agentBridge@*` release and
   extract it into `Equicord/src/userplugins/`, or sync it from a clone of this
   repository:

   ```sh
   # macOS / Linux
   EQUICORD_DIR=~/Equicord pnpm equicord:sync agentBridge
   ```

   ```powershell
   # Windows PowerShell
   $env:EQUICORD_DIR = "$HOME\Equicord"; pnpm equicord:sync agentBridge
   ```

2. Rebuild Equicord with `pnpm build` and restart Discord (run `pnpm inject`
   once if Equicord isn't injected yet).
3. Enable **AgentBridge** in Settings → Equicord → Plugins. The plugin settings
   show your endpoint and token with copy buttons.

## Connecting an agent

The server listens on `http://127.0.0.1:8765/mcp` by default and requires the
bearer token shown in the plugin settings.

### Claude Code

```sh
claude mcp add --transport http discord http://127.0.0.1:8765/mcp --header "Authorization: Bearer <token>"
```

### Other MCP clients

```json
{
  "mcpServers": {
    "discord": {
      "type": "http",
      "url": "http://127.0.0.1:8765/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

### WebMCP

Nothing to configure. When the page exposes `document.modelContext`, the tools
are registered at startup and removed when the plugin stops. Chrome ships WebMCP
as an origin trial, so most browsers won't have it yet.

## Tools

| Tool              | Kind   | What it does                                  |
| ----------------- | ------ | --------------------------------------------- |
| `get_context`     | read   | Signed in user, open server and channel       |
| `list_guilds`     | read   | Your servers                                  |
| `list_channels`   | read   | Visible channels of a server, with `can_send` |
| `list_dms`        | read   | DMs and group DMs, most recent first          |
| `read_messages`   | read   | Recent messages, paging with `before`         |
| `search_messages` | read   | Discord search in a server or a DM            |
| `get_user`        | read   | Basic user info                               |
| `open_channel`    | action | Navigates the client, optionally to a message |
| `send_message`    | action | Sends a message or a reply                    |
| `add_reaction`    | action | Reacts with a unicode emoji or `name:id`      |
| `edit_message`    | action | Edits one of your own messages                |
| `delete_message`  | action | Deletes one of your own messages              |

## Settings

| Setting                 | Default | Description                                      |
| ----------------------- | ------- | ------------------------------------------------ |
| Run a local MCP server  | `true`  | Starts the MCP server (desktop only)             |
| Port                    | `8765`  | Port on `127.0.0.1`                              |
| Register with WebMCP    | `true`  | Registers the tools when the browser supports it |
| Allow actions           | `true`  | When off, only read tools work                   |
| Ask before every action | `true`  | Shows Allow, Deny or Allow until restart         |

## Security

- The server binds to `127.0.0.1` only and requires a 256 bit bearer token.
  **Regenerate token** in the settings disconnects every agent.
- Requests with a non localhost `Origin` header are rejected, which blocks DNS
  rebinding from web pages. Bodies are capped at 1 MB.
- Message content written by other people reaches the agent as data. The tool
  descriptions, the server instructions and the WebMCP `untrustedContentHint`
  all say so, but a message crafted to steer the agent can still try. Keep
  approvals on in servers you don't trust.

## How it works

```
agent ──HTTP──▶ native.ts (Electron main) ──executeJavaScript──▶ runTool (Discord window)
                                                                  ├─ approval dialog
                                                                  └─ tools.ts → Discord stores and REST API
```

`native.ts` hosts the MCP server in Electron's main process. A `tools/call` is
forwarded to the Discord window, where `runTool` asks for approval, validates
the arguments and runs the tool from `tools.ts`. WebMCP calls go straight to
`runTool`, so both transports share the same tools and the same checks.

## Development

Run the commands from the repository root. See the
[root README](../../README.md#development) for the full list.

```sh
pnpm test                        # unit tests, including this plugin
pnpm equicord:check agentBridge  # typecheck and build inside Equicord
pnpm --filter @equicord-userplugins/agent-bridge bump  # release a new version
```

`src/native.ts` and its tests also typecheck on their own with
`pnpm --filter @equicord-userplugins/agent-bridge typecheck`.

## Support

AgentBridge is free. To support it, see [Sponsor](../../README.md#sponsor).

## License

[GPL-3.0-or-later](../../LICENSE.md), like Equicord and Vencord.
