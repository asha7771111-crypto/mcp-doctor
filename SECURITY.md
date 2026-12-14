# Security Policy

## Reporting a Vulnerability

If you discover a security issue in `mcp-doctor` (for example, a secret-detection bypass or command-injection risk during `--probe`), please open a private security advisory on GitHub or email the maintainer instead of posting exploit details publicly.

## Safe Defaults
- Static auditing (`mcp-doctor` with no flags) is **100% offline** and never spawns configured MCP servers.
- Live probing (`--probe`) only runs when explicitly requested by the user and enforces a strict per-server timeout.
- Auto-fix (`--fix`) always writes a `.bak` backup before modifying any file and supports `--dry-run`.
