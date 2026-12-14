import { spawn } from 'node:child_process';
import type { McpServerConfig, ProbedTool, ProbeResult } from './types.js';

/**
 * Rough token estimation for JSON schemas and tool descriptions (~4 chars per token).
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

interface RawTool {
  name?: string;
  description?: string;
  inputSchema?: unknown;
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string;
  result?: {
    tools?: RawTool[];
  };
  error?: { code?: number; message?: string };
}

function summarizeTools(rawTools: RawTool[]): {
  toolCount: number;
  estimatedTokens: number;
  heaviestTools: ProbedTool[];
} {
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

  return {
    toolCount: analyzed.length,
    estimatedTokens: totalTokens,
    heaviestTools: analyzed.slice(0, 5),
  };
}

function parseSseOrJsonPayload(body: string): JsonRpcResponse | undefined {
  const trimmed = body.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed) as JsonRpcResponse;
  }
  // Parse Server-Sent Events (`data: {...}`)
  for (const line of trimmed.split(/\r?\n/)) {
    if (line.startsWith('data:')) {
      const payload = line.slice(5).trim();
      if (payload.startsWith('{')) {
        try {
          return JSON.parse(payload) as JsonRpcResponse;
        } catch {
          // continue scanning
        }
      }
    }
  }
  return undefined;
}

/**
 * Probe a Streamable HTTP MCP server using built-in fetch (zero runtime dependencies).
 */
export async function probeHttpServer(
  server: McpServerConfig,
  timeoutMs = 5000,
): Promise<ProbeResult> {
  if (!server.url) {
    return {
      serverName: server.name,
      sourceFile: server.sourceFile,
      status: 'skipped',
      errorMessage: 'No URL configured for HTTP server',
    };
  }

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const baseHeaders: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...(server.headers ?? {}),
  };

  try {
    const initRes = await fetch(server.url, {
      method: 'POST',
      headers: baseHeaders,
      signal: controller.signal,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'mcp-doctor', version: '0.2.0' },
        },
      }),
    });

    if (!initRes.ok) {
      return {
        serverName: server.name,
        sourceFile: server.sourceFile,
        status: 'error',
        latencyMs: Date.now() - startedAt,
        errorMessage: `HTTP ${initRes.status} during initialize`,
      };
    }

    const sessionId = initRes.headers.get('mcp-session-id');
    const initBody = await initRes.text();
    const initMsg = parseSseOrJsonPayload(initBody);
    if (initMsg?.error) {
      return {
        serverName: server.name,
        sourceFile: server.sourceFile,
        status: 'error',
        latencyMs: Date.now() - startedAt,
        errorMessage: initMsg.error.message ?? 'Initialize returned JSON-RPC error',
      };
    }

    const nextHeaders: Record<string, string> = {
      ...baseHeaders,
      ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
    };

    const listRes = await fetch(server.url, {
      method: 'POST',
      headers: nextHeaders,
      signal: controller.signal,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: {},
      }),
    });

    if (!listRes.ok) {
      return {
        serverName: server.name,
        sourceFile: server.sourceFile,
        status: 'error',
        latencyMs: Date.now() - startedAt,
        errorMessage: `HTTP ${listRes.status} during tools/list`,
      };
    }

    const listBody = await listRes.text();
    const listMsg = parseSseOrJsonPayload(listBody);
    if (!listMsg || listMsg.error) {
      return {
        serverName: server.name,
        sourceFile: server.sourceFile,
        status: 'error',
        latencyMs: Date.now() - startedAt,
        errorMessage: listMsg?.error?.message ?? 'Unreadable tools/list response',
      };
    }

    const stats = summarizeTools(listMsg.result?.tools ?? []);
    return {
      serverName: server.name,
      sourceFile: server.sourceFile,
      status: 'ok',
      latencyMs: Date.now() - startedAt,
      ...stats,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      serverName: server.name,
      sourceFile: server.sourceFile,
      status: isAbort ? 'timeout' : 'error',
      latencyMs: Date.now() - startedAt,
      errorMessage: isAbort
        ? `Timed out after ${timeoutMs}ms waiting for HTTP MCP response`
        : err instanceof Error
          ? err.message
          : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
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
      errorMessage: `Unsupported transport for stdio probe: ${server.transport}`,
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

          const stats = summarizeTools(msg.result?.tools ?? []);
          finish({
            serverName: server.name,
            sourceFile: server.sourceFile,
            status: 'ok',
            latencyMs: Date.now() - startedAt,
            ...stats,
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
        clientInfo: { name: 'mcp-doctor', version: '0.2.0' },
      },
    });
  });
}

/**
 * Probe any supported MCP server (stdio or Streamable HTTP).
 */
export function probeServer(server: McpServerConfig, timeoutMs = 5000): Promise<ProbeResult> {
  if (server.disabled) {
    return Promise.resolve({
      serverName: server.name,
      sourceFile: server.sourceFile,
      status: 'skipped',
      errorMessage: 'Server is disabled in config',
    });
  }
  if (server.transport === 'stdio') {
    return probeStdioServer(server, timeoutMs);
  }
  if (server.transport === 'http') {
    return probeHttpServer(server, timeoutMs);
  }
  return Promise.resolve({
    serverName: server.name,
    sourceFile: server.sourceFile,
    status: 'skipped',
    errorMessage: `Live probe supports stdio and Streamable HTTP servers (found: ${server.transport})`,
  });
}
