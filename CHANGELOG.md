# Changelog

All notable changes to `mcp-doctor` are documented in this file.

## [0.2.0] - 2026-12-14

### Added
- **Streamable HTTP MCP live probing** (`--probe`) using built-in `fetch` with zero runtime dependencies (supports both JSON and SSE responses plus `mcp-session-id` propagation).
- **Safe auto-fix mode** (`--fix` and `--dry-run`) that creates a `.bak` backup, replaces hardcoded secrets in `env`/`headers` with `${ENV_VAR}` references, and upgrades non-local `http://` endpoints to `https://`.
- Added `CONTRIBUTING.md`, `SECURITY.md`, and `CHANGELOG.md`.

## [0.1.0] - 2026-12-14

### Added
- Initial release with auto-discovery for Claude Desktop, Claude Code, Cursor, Windsurf, VS Code, Codex CLI, and Antigravity.
- 9 security, config, and token-bloat audit rules (`SEC-001`–`SEC-004`, `CFG-000`–`CFG-003`, `TOK-001`) with 0–100 Health Score.
- Stdio JSON-RPC 2.0 live probe, `--demo`, `--json`, and `--fail-on <severity>` CI mode.
