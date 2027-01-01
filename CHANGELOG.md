# Changelog

All notable changes to `mcp-doctor` are documented in this file.

## [0.5.0] - 2027-01-01

### Added
- **Shareable health-check card (`--card`)**: compact screenshot-friendly summary with score, findings, context cost, and top issues.
- Terminal report footer now links to the issue tracker for unexpected findings.

### Fixed
- MCP tool annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) declared for both tools.

## [0.4.0] - 2026-12-15

### Added
- **Stdio MCP Server mode (`--mcp`)**: Run `mcp-doctor` itself as a zero-dependency MCP server exposing `audit_mcp_configs` and `mcp_doctor_markdown_report` tools directly inside Claude Desktop, Claude Code, Cursor, or Codex CLI.
- **MCP Registry manifest (`server.json`)** for official MCP Registry discovery.
- Self-probe integration test verifying `mcp-doctor --mcp` JSON-RPC 2.0 handshake and tool schemas.

## [0.3.0] - 2026-12-15

### Added
- **SARIF 2.1.0 output (`--sarif`)** for native GitHub Code Scanning integration.
- **Markdown report output (`--markdown`)** for PR comments and `$GITHUB_STEP_SUMMARY`.
- **Reusable Composite GitHub Action (`action.yml`)** so teams can audit MCP configs in CI with `uses: asha7771111-crypto/mcp-doctor@v0.3.0`.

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
