# Contributing to `mcp-doctor`

Contributions are welcome! `mcp-doctor` aims to stay fast, reliable, and **zero runtime dependencies**.

## Local Setup

```bash
git clone https://github.com/asha7771111-crypto/mcp-doctor.git
cd mcp-doctor
npm install
npm run lint
npm test
```

## Guidelines
- Keep runtime dependencies at **0** (use Node.js built-ins `node:fs`, `node:http`, `fetch`, etc.).
- Add unit tests in `src/test/` for every new audit rule, client discovery path, or CLI flag.
- Run `npm run lint && npm test` before opening a Pull Request.
