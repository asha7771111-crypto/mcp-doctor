import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  auditConfigs,
  calculateHealthScore,
  estimateTokens,
  fixConfigFile,
  formatMarkdownReport,
  formatShareCard,
  formatSarifReport,
  formatTerminalReport,
  loadConfigFile,
  MCP_TOOLS,
  probeHttpServer,
  probeStdioServer,
  runDoctor,
  stripJsonComments,
} from '../index.js';
import { parseArgs } from '../cli.js';
import type { McpServerConfig } from '../types.js';

test('stripJsonComments removes line and block comments without breaking URLs', () => {
  const input = `{
    // comment line
    "url": "https://example.com/mcp", /* inline comment */
    "name": "demo"
  }`;
  const parsed = JSON.parse(stripJsonComments(input));
  assert.equal(parsed.url, 'https://example.com/mcp');
  assert.equal(parsed.name, 'demo');
});

test('auditConfigs flags hardcoded secrets, unpinned npx, broad paths, and http endpoints', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-doctor-test-'));
  const cfgPath = path.join(tmpDir, 'mcp.json');
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({
      mcpServers: {
        leaky: {
          command: 'npx',
          args: ['-y', '@modelcontextprotocol/server-github', '/'],
          env: {
            GITHUB_PERSONAL_ACCESS_TOKEN: 'ghp_1234567890abcdefghijklmnop',
          },
        },
        insecureHttp: {
          url: 'http://mcp.remote.example.com/sse',
        },
        safeServer: {
          command: 'npx',
          args: ['-y', '@modelcontextprotocol/server-memory@0.6.2'],
          env: {
            API_KEY: '${MY_API_KEY}',
          },
        },
      },
    }),
  );

  const loaded = loadConfigFile(cfgPath, 'Test');
  assert.equal(loaded.exists, true);
  assert.equal(loaded.servers.length, 3);

  const findings = auditConfigs([loaded], { skipCommandCheck: true });
  const ruleIds = new Set(findings.map((f) => f.ruleId));

  assert.ok(ruleIds.has('SEC-001'), 'expected SEC-001 for hardcoded token');
  assert.ok(ruleIds.has('SEC-002'), 'expected SEC-002 for unpinned npx package');
  assert.ok(ruleIds.has('SEC-003'), 'expected SEC-003 for root filesystem path');
  assert.ok(ruleIds.has('SEC-004'), 'expected SEC-004 for plain HTTP remote endpoint');

  // safeServer should produce zero findings
  const safeFindings = findings.filter((f) => f.serverName === 'safeServer');
  assert.equal(safeFindings.length, 0);

  const { score, grade } = calculateHealthScore(findings);
  assert.ok(score < 60);
  assert.ok(['D', 'F'].includes(grade));

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('probeStdioServer handshakes with a mock stdio MCP server and counts tokens', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-doctor-mock-'));
  const mockScript = path.join(tmpDir, 'mock-mcp.mjs');
  fs.writeFileSync(
    mockScript,
    `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'mock', version: '1.0.0' } }
    }) + '\\n');
  } else if (msg.method === 'tools/list') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        tools: [
          { name: 'search_docs', description: 'Search project documentation by keyword', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } },
          { name: 'ping', description: 'Health check', inputSchema: { type: 'object', properties: {} } }
        ]
      }
    }) + '\\n');
  }
});
`,
  );

  const server: McpServerConfig = {
    name: 'mock-server',
    sourceFile: 'test.json',
    client: 'Test',
    transport: 'stdio',
    command: process.execPath,
    args: [mockScript],
    raw: {},
  };

  const result = await probeStdioServer(server, 3000);
  assert.equal(result.status, 'ok');
  assert.equal(result.toolCount, 2);
  assert.ok((result.estimatedTokens ?? 0) > 20);
  assert.equal(result.heaviestTools?.[0]?.name, 'search_docs');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('runDoctor demo mode produces a complete report and terminal output', async () => {
  const report = await runDoctor({ demo: true });
  assert.equal(report.mode, 'demo');
  assert.equal(report.configsScanned, 2);
  assert.equal(report.serversFound, 4);
  assert.ok(report.totalEstimatedTokens > 5000);
  assert.ok(report.findings.some((f) => f.ruleId === 'TOK-001'));

  const output = formatTerminalReport(report, false);
  assert.ok(output.includes('mcp-doctor'));
  assert.ok(output.includes('Health Score'));
  assert.ok(output.includes('SEC-001'));
});

test('parseArgs and estimateTokens handle CLI flags and token estimates', () => {
  const opts = parseArgs(['--config', './.mcp.json', '--probe', '--timeout', '3000', '--fail-on', 'high', '--json']);
  assert.deepEqual(opts.configs, ['./.mcp.json']);
  assert.equal(opts.probe, true);
  assert.equal(opts.probeTimeoutMs, 3000);
  assert.equal(opts.failOn, 'high');
  assert.equal(opts.json, true);

  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('12345678'), 2);
});

test('probeHttpServer handshakes with a local Streamable HTTP MCP server', async () => {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString();
    });
    req.on('end', () => {
      const msg = JSON.parse(body);
      res.setHeader('content-type', 'application/json');
      if (msg.method === 'initialize') {
        res.setHeader('mcp-session-id', 'sess-123');
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: { protocolVersion: '2024-11-05', capabilities: { tools: {} } },
          }),
        );
      } else if (msg.method === 'tools/list') {
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              tools: [
                {
                  name: 'remote_query',
                  description: 'Execute a read-only SQL query over HTTP',
                  inputSchema: { type: 'object', properties: { sql: { type: 'string' } } },
                },
              ],
            },
          }),
        );
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  try {
    const result = await probeHttpServer(
      {
        name: 'remote-http',
        sourceFile: 'test.json',
        client: 'Test',
        transport: 'http',
        url: `http://127.0.0.1:${port}/mcp`,
        raw: {},
      },
      3000,
    );
    assert.equal(result.status, 'ok');
    assert.equal(result.toolCount, 1);
    assert.equal(result.heaviestTools?.[0]?.name, 'remote_query');
    assert.ok((result.estimatedTokens ?? 0) > 15);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('fixConfigFile safely redacts secrets, upgrades http URLs, and creates a backup', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-doctor-fix-'));
  const cfgPath = path.join(tmpDir, 'mcp.json');
  fs.writeFileSync(
    cfgPath,
    JSON.stringify(
      {
        mcpServers: {
          github: {
            command: 'npx',
            args: ['-y', '@modelcontextprotocol/server-github@0.6.2'],
            env: {
              GITHUB_TOKEN: 'ghp_1234567890abcdefghijklmnop',
            },
          },
          remote: {
            url: 'http://mcp.example.com/v1',
            headers: {
              Authorization: 'Bearer sk-proj-1234567890abcdefghijklmnop',
            },
          },
        },
      },
      null,
      2,
    ),
  );

  const dry = fixConfigFile(cfgPath, { dryRun: true });
  assert.equal(dry.written, false);
  assert.equal(dry.actions.length, 3);

  const applied = fixConfigFile(cfgPath);
  assert.equal(applied.written, true);
  assert.ok(applied.backupPath && fs.existsSync(applied.backupPath));

  const updated = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  assert.equal(updated.mcpServers.github.env.GITHUB_TOKEN, '${GITHUB_TOKEN}');
  assert.equal(updated.mcpServers.remote.url, 'https://mcp.example.com/v1');
  assert.equal(updated.mcpServers.remote.headers.Authorization, 'Bearer ${AUTHORIZATION}');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('formatSarifReport emits valid SARIF 2.1.0 structure and formatMarkdownReport emits table', async () => {
  const report = await runDoctor({ demo: true });

  const sarif = formatSarifReport(report, '0.3.0') as {
    version: string;
    runs: Array<{
      tool: { driver: { name: string; version: string; rules: Array<{ id: string }> } };
      results: Array<{ ruleId: string; level: string }>;
    }>;
  };
  assert.equal(sarif.version, '2.1.0');
  assert.equal(sarif.runs.length, 1);
  assert.equal(sarif.runs[0].tool.driver.name, 'mcp-doctor');
  assert.ok(sarif.runs[0].tool.driver.rules.length >= 4);
  assert.equal(sarif.runs[0].results.length, report.findings.length);
  assert.ok(sarif.runs[0].results.some((r) => r.ruleId === 'SEC-001' && r.level === 'error'));

  const md = formatMarkdownReport(report);
  assert.ok(md.includes('## 🩺 mcp-doctor Audit Report'));
  assert.ok(md.includes('| Severity | Rule | Server | Issue | Fix |'));
  assert.ok(md.includes('SEC-001'));

  const cliOpts = parseArgs(['--sarif', '--markdown', '--demo']);
  assert.equal(cliOpts.sarif, true);
  assert.equal(cliOpts.markdown, true);
});

test('mcp-doctor --mcp serves valid JSON-RPC 2.0 MCP tools and passes self-probe', async () => {
  const cliDistPath = path.resolve(import.meta.dirname, '..', 'cli.js');
  const result = await probeStdioServer(
    {
      name: 'mcp-doctor-self',
      sourceFile: 'self',
      client: 'Test',
      transport: 'stdio',
      command: process.execPath,
      args: [cliDistPath, '--mcp'],
      raw: {},
    },
    3000,
  );
  assert.equal(result.status, 'ok');
  assert.equal(result.toolCount, 2);
  assert.ok(result.heaviestTools?.some((t) => t.name === 'audit_mcp_configs'));
});

test('MCP tools declare accurate annotation hints', () => {
  const audit = MCP_TOOLS.find((t) => t.name === 'audit_mcp_configs');
  const report = MCP_TOOLS.find((t) => t.name === 'mcp_doctor_markdown_report');
  assert.ok(audit);
  assert.ok(report);
  // probe=true launches configured server processes and sends network
  // requests, so the audit tool is neither read-only nor closed-world.
  assert.deepEqual(audit.annotations, {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  });
  // The report tool hard-disables probing and only reads local configs.
  assert.deepEqual(report.annotations, {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  });
});


test('formatShareCard renders a compact shareable card with feedback link', async () => {
  const report = await runDoctor({ demo: true });
  const card = formatShareCard(report);
  assert.ok(card.includes('mcp-doctor — MCP config health check'));
  assert.ok(card.includes(`Health Score  ${report.score}/100`));
  assert.ok(card.includes('Top issues:'));
  assert.ok(card.includes('npx @asha7771111/mcp-doctor --card'));
  assert.ok(card.includes('github.com/asha7771111-crypto/mcp-doctor/issues'));
  const opts = parseArgs(['--card']);
  assert.equal(opts.card, true);
});

test('CFG-004 flags hardcoded home paths and SEC-002 fix strips @latest', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-doctor-home-'));
  const cfgPath = path.join(tmpDir, '.mcp.json');
  fs.writeFileSync(cfgPath, JSON.stringify({ mcpServers: {
    local: { command: 'uv', args: ['run', 'python', '/Users/someone/workspace/server.py'] },
    unpinned: { command: 'npx', args: ['chrome-devtools-mcp@latest'] },
  }}));
  const loaded = loadConfigFile(cfgPath, 'Test');
  const findings = auditConfigs([loaded], { skipCommandCheck: true });
  assert.ok(findings.some((f) => f.ruleId === 'CFG-004' && f.serverName === 'local'));
  const sec002 = findings.find((f) => f.ruleId === 'SEC-002');
  assert.ok(sec002 && sec002.remediation.includes('"chrome-devtools-mcp@1.2.3"'));
  assert.ok(sec002 && !sec002.remediation.includes('@latest@'));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
