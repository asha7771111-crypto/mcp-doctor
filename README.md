# 🩺 mcp-doctor

**Diagnose, audit, and optimize your Model Context Protocol (MCP) server configurations — security checks, token budget analysis, and live health probes with zero runtime dependencies.**

[English](./README.md) · [简体中文](./README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/%40asha7771111%2Fmcp-doctor.svg)](https://www.npmjs.com/package/@asha7771111/mcp-doctor)
[![GitHub stars](https://img.shields.io/github/stars/asha7771111-crypto/mcp-doctor.svg?style=social)](https://github.com/asha7771111-crypto/mcp-doctor/stargazers)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 18.18](https://img.shields.io/badge/node-%3E%3D18.18-brightgreen.svg)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-success.svg)](#why-mcp-doctor)
[![M8ven Score](https://m8ven.ai/badge/mcp/asha7771111-crypto-mcp-doctor-vyx3nt?v=8cf0cb02bfef6a6ec44bec920d2ee7ab)](https://m8ven.ai/mcp/asha7771111-crypto-mcp-doctor-vyx3nt?s=readme)

<p align="center">
  <img src="./assets/demo.svg" alt="mcp-doctor terminal report preview" width="820" />
</p>

---

## Why `mcp-doctor`?

As AI coding agents (**Claude Desktop**, **Claude Code**, **Codex CLI**, **Cursor**, **Windsurf**, **VS Code**, **Antigravity**) connect to more MCP servers, two hidden problems quickly pile up:

1. **Security & Supply-Chain Risks** — Plaintext API keys committed in `mcp.json`, unpinned `npx -y` packages pulling arbitrary code on startup, overly broad `/` or `~` filesystem mounts, and unencrypted `http://` remote endpoints.
2. **Context / Token Bloat** — Every connected MCP server injects its full `tools/list` JSON schema into every LLM turn. A handful of noisy servers can silently burn **5,000–15,000+ tokens** before you even type a prompt.

`mcp-doctor` scans your MCP configurations in milliseconds, gives you a **0–100 Health Score**, and optionally probes live stdio servers to show exact latency and per-tool token cost — with **zero runtime dependencies**.

---

## Quick Start

```bash
# Preview a realistic diagnostic report immediately
npx @asha7771111/mcp-doctor --demo

# Auto-discover and statically audit all MCP configs on your machine (safe, offline)
npx @asha7771111/mcp-doctor

# Audit a specific config file and live-probe stdio & Streamable HTTP servers
npx @asha7771111/mcp-doctor --config ./.mcp.json --probe

# Preview safe auto-fixes (redact hardcoded secrets → ${ENV_VAR}, upgrade http:// → https://)
npx @asha7771111/mcp-doctor --config ./.mcp.json --fix --dry-run

# Apply auto-fixes (automatically creates a .bak backup)
npx @asha7771111/mcp-doctor --config ./.mcp.json --fix

# Print a compact shareable health-check card (screenshot-friendly)
npx @asha7771111/mcp-doctor --card

# Use as a CI gate (exit code 1 if any high/critical findings exist)
npx @asha7771111/mcp-doctor --config ./.mcp.json --fail-on high --json
```

---

## Sample Output

```text
🩺 mcp-doctor — MCP Security, Config & Token Budget Diagnostics
──────────────────────────────────────────────────────────────────
  Health Score : 31/100 (Grade F)  ██████░░░░░░░░░░░░░░
  Scope        : 2 config(s) scanned · 4 MCP server(s) found · mode=demo
  Findings     : 1 critical · 2 high · 2 medium · 0 low
  Context Cost : ~7,520 tokens injected per turn by probed MCP tool schemas
──────────────────────────────────────────────────────────────────

📂 Discovered Configurations
  • Claude Desktop (Demo) (3 server(s)) ~/.config/Claude/claude_desktop_config.json
  • Cursor (Project Demo) (1 server(s)) ./.cursor/mcp.json

⚡ Live Probe & Token Footprint
  • github OK (312ms) — 26 tool(s), ~5,420 tokens
    Heaviest tools: create_or_update_file (~460t), search_issues (~380t), create_pull_request (~340t)
  • filesystem OK (145ms) — 11 tool(s), ~1,680 tokens
    Heaviest tools: edit_file (~280t), directory_tree (~160t)
  • postgres-readonly OK (198ms) — 3 tool(s), ~420 tokens
    Heaviest tools: query (~190t)

🔍 Audit Findings (5)

  [CRITICAL] SEC-001 · github — Hardcoded GitHub Personal Access Token in env.GITHUB_PERSONAL_ACCESS_TOKEN
    Fix: Reference an environment variable (e.g. "${MY_API_KEY}") or load secrets from your OS keychain.

  [HIGH] SEC-002 · github — Unpinned package "@modelcontextprotocol/server-github" executed via npx
    Fix: Pin an exact version, e.g. "@modelcontextprotocol/server-github@1.2.3".
```

---

## Supported Clients (Auto-Discovery)

`mcp-doctor` automatically checks standard MCP configuration paths on macOS, Linux, and Windows:

- **Claude Desktop** (`claude_desktop_config.json`)
- **Claude Code** (`~/.claude.json`, `./.mcp.json`)
- **Cursor** (`~/.cursor/mcp.json`, `./.cursor/mcp.json`)
- **Windsurf** (`~/.codeium/windsurf/mcp_config.json`)
- **VS Code** (`./.vscode/mcp.json`)
- **Codex CLI** (`~/.codex/mcp.json`)
- **Antigravity** (`~/.gemini/antigravity/mcp_config.json`)

---

## Audit Rules

| Rule ID | Severity | What It Checks |
| --- | --- | --- |
| `SEC-001` | Critical / High | Hardcoded API keys, tokens, and plaintext credentials in `env`, `headers`, or `args` |
| `SEC-002` | High | Unpinned packages executed via `npx`, `uvx`, `bunx`, or `pnpx` (supply-chain risk) |
| `SEC-003` | High | Overly broad filesystem paths (`/`, `~`, `$HOME`) or sandbox bypass flags |
| `SEC-004` | Medium | Unencrypted remote `http://` MCP endpoints (non-localhost) |
| `TOK-001` | Medium | Bloated MCP servers injecting `>= 3,500` estimated tool-schema tokens per turn (`--probe`) |
| `CFG-000` | High | Invalid JSON syntax in MCP configuration files |
| `CFG-001` | Medium | Malformed remote MCP server URL |
| `CFG-002` | Medium | Missing local executable / command not found on `PATH` |
| `CFG-003` | Low | Duplicate MCP server names across multiple configuration files |

---

## Use as an MCP Server (`--mcp`)

You can also run `mcp-doctor` itself as a zero-dependency stdio MCP server inside Claude Desktop, Cursor, or Codex CLI:

```json
{
  "mcpServers": {
    "mcp-doctor": {
      "command": "npx",
      "args": ["-y", "@asha7771111/mcp-doctor@0.4.0", "--mcp"]
    }
  }
}
```

It exposes two tools: `audit_mcp_configs` and `mcp_doctor_markdown_report`.

---

## GitHub Actions CI Example

Use the built-in Composite GitHub Action (posts a Markdown summary to `$GITHUB_STEP_SUMMARY` and optionally exports SARIF 2.1.0 for GitHub Code Scanning):

```yaml
- uses: asha7771111-crypto/mcp-doctor@v0.3.0
  with:
    config: ./.mcp.json
    fail-on: high
    sarif-output: mcp-doctor.sarif

- uses: github/codeql-action/upload-sarif@v3
  if: always()
  with:
    sarif_file: mcp-doctor.sarif
```

---

## Programmatic API

```ts
import { runDoctor, formatTerminalReport } from 'mcp-doctor';

const report = await runDoctor({
  configs: ['./.mcp.json'],
  probe: true,
});

console.log(formatTerminalReport(report));
```

---

## Development

```bash
npm install
npm run lint
npm test
```

## License

[MIT](./LICENSE)
