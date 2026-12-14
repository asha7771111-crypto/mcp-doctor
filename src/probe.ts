import { spawn } from 'node:child_process';
import type { McpServerConfig, ProbedTool, ProbeResult } from './types.js';

/**
 * Rough token estimation for JSON schemas and tool descriptions (~4 chars per token).
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string;
  result?: {
    tools?: Array<{
      name?: string;
      description?: string;
      inputSchema?: unknown;
    }>;
  };
  error?: { code?: number; message?: string };
}

/**
 * Probe a stdio MCP server by sending JSON-RPC 2.0 `initialize` + `notifications/initialized` + `tools/list`.
 */
export function probeStdioServer(
  server: McpServerConfig,
  timeoutMs = 5000,
): Promise<ProbeResult> {
  if (server.disabled) {
    return Promise.resolve({
      serverName: server.name,
      sourceFile: server.sourceFile,
      status: 'skipped',
      errorMessage: 'Server is disabled in config',
    });
  }

  if (server.transport !== 'stdio' || !server.command) {
    return Promise.resolve({
      serverName: server.name,
      sourceFile: server.sourceFile,
      status: 'skipped',
      errorMessage: `Live probe currently supports stdio servers (found: ${server.transport})`,
    });
  }

  return new Promise((resolve) => {
    const startedAt = Date.now();
    let settled = false;
    let buffer = '';
    let stderrOutput = '';
    let sentToolsList = false;

    const child = spawn(server.command!, server.args ?? [], {
      env: { ...process.env, ...(server.env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const finish = (result: ProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({
        serverName: server.name,
        sourceFile: server.sourceFile,
        status: 'timeout',
        latencyMs: Date.now() - startedAt,
        errorMessage: `Timed out after ${timeoutMs}ms waiting for MCP handshake/tools response`,
      });
    }, timeoutMs);

    const sendMessage = (payload: Record<string, unknown>) => {
      if (child.stdin && !child.stdin.destroyed) {
        child.stdin.write(`${JSON.stringify(payload)}\n`);
      }
    };

    child.on('error', (err) => {
      finish({
        serverName: server.name,
        sourceFile: server.sourceFile,
        status: 'error',
        latencyMs: Date.now() - startedAt,
        errorMessage: err.message,
      });
    });

    child.on('close', (code) => {
      if (!settled) {
        finish({
          serverName: server.name,
          sourceFile: server.sourceFile,
          status: 'error',
          latencyMs: Date.now() - startedAt,
          errorMessage:
            stderrOutput.trim().slice(0, 200) || `Process exited prematurely with code ${code}`,
        });
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrOutput += chunk.toString('utf8');
    });

    child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('{')) continue;

        let msg: JsonRpcResponse;
        try {
          msg = JSON.parse(trimmed) as JsonRpcResponse;
        } catch {
          continue;
        }

        if (msg.id === 1 && !sentToolsList) {
          if (msg.error) {
            finish({
              serverName: server.name,
              sourceFile: server.sourceFile,
              status: 'error',
              latencyMs: Date.now() - startedAt,
              errorMessage: msg.error.message ?? 'Initialize returned JSON-RPC error',
            });
            return;
          }
          sentToolsList = true;
          sendMessage({
            jsonrpc: '2.0',
            method: 'notifications/initialized',
          });
          sendMessage({
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/list',
            params: {},
          });
        } else if (msg.id === 2) {
          if (msg.error) {
            finish({
              serverName: server.name,
              sourceFile: server.sourceFile,
              status: 'error',
              latencyMs: Date.now() - startedAt,
              errorMessage: msg.error.message ?? 'tools/list returned JSON-RPC error',
            });
            return;
          }

          const rawTools = msg.result?.tools ?? [];
          const analyzed: ProbedTool[] = rawTools.map((t) => {
            const serialized = JSON.stringify(t);
            return {
              name: t.name ?? '(unnamed)',
              descriptionLength: t.description?.length ?? 0,
              schemaBytes: Buffer.byteLength(serialized, 'utf8'),
              estimatedTokens: estimateTokens(serialized),
            };
          });

          analyzed.sort((a, b) => b.estimatedTokens - a.estimatedTokens);
          const totalTokens = analyzed.reduce((acc, t) => acc + t.estimatedTokens, 0);

          finish({
            serverName: server.name,
            sourceFile: server.sourceFile,
            status: 'ok',
            latencyMs: Date.now() - startedAt,
            toolCount: analyzed.length,
            estimatedTokens: totalTokens,
            heaviestTools: analyzed.slice(0, 5),
          });
          return;
        }
      }
    });

    sendMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'mcp-doctor', version: '0.1.0' },
      },
    });
  });
}
