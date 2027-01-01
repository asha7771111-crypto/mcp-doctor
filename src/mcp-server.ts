import readline from 'node:readline';
import { formatMarkdownReport, runDoctor } from './index.js';

const SERVER_INFO = {
  name: 'mcp-doctor',
  version: '0.4.0',
};

export const MCP_TOOLS = [
  {
    name: 'audit_mcp_configs',
    description:
      'Audit local or specified Model Context Protocol (MCP) JSON configurations for hardcoded secrets, unpinned npx/uvx packages, broad filesystem permissions, and insecure HTTP endpoints. Returns a 0-100 health score and remediation advice.',
    inputSchema: {
      type: 'object',
      properties: {
        config_path: {
          type: 'string',
          description: 'Optional path to a specific MCP JSON config file. Omit to auto-discover configs.',
        },
        probe: {
          type: 'boolean',
          description:
            'Set true to live-probe stdio & Streamable HTTP MCP servers for latency and token footprint. Probing launches the configured server processes and sends network requests to the configured endpoints.',
        },
        demo: {
          type: 'boolean',
          description: 'Set true to run against built-in demo data.',
        },
      },
      additionalProperties: false,
    },
    annotations: {
      // probe=true launches configured server processes and sends network
      // requests, so this is not read-only or closed-world even though the
      // audit itself never modifies configuration files.
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: 'mcp_doctor_markdown_report',
    description:
      'Run mcp-doctor and return a concise Markdown summary table of MCP security findings and token footprint.',
    inputSchema: {
      type: 'object',
      properties: {
        config_path: {
          type: 'string',
          description: 'Optional path to a specific MCP JSON config file.',
        },
        demo: {
          type: 'boolean',
          description: 'Set true to preview a sample Markdown report.',
        },
      },
      additionalProperties: false,
    },
    annotations: {
      // Probing is hard-disabled for this tool: it only reads local config
      // files and returns Markdown text without writing anything.
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
];

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: Record<string, unknown>;
}

function sendResponse(payload: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

async function handleRequest(msg: JsonRpcRequest): Promise<void> {
  const { id, method, params } = msg;

  // Notifications have no id and expect no response
  if (id === undefined || id === null) {
    return;
  }

  if (method === 'initialize') {
    sendResponse({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      },
    });
    return;
  }

  if (method === 'ping') {
    sendResponse({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  if (method === 'tools/list') {
    sendResponse({
      jsonrpc: '2.0',
      id,
      result: { tools: MCP_TOOLS },
    });
    return;
  }

  if (method === 'tools/call') {
    const toolName = typeof params?.name === 'string' ? params.name : '';
    const args = (params?.arguments && typeof params.arguments === 'object'
      ? (params.arguments as Record<string, unknown>)
      : {}) as Record<string, unknown>;

    const configs = typeof args.config_path === 'string' && args.config_path.trim()
      ? [args.config_path.trim()]
      : [];
    const probe = args.probe === true;
    const demo = args.demo === true;

    try {
      if (toolName === 'audit_mcp_configs') {
        const report = await runDoctor({ configs, probe, demo });
        sendResponse({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(report, null, 2) }],
          },
        });
        return;
      }

      if (toolName === 'mcp_doctor_markdown_report') {
        const report = await runDoctor({ configs, probe: false, demo });
        sendResponse({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: formatMarkdownReport(report) }],
          },
        });
        return;
      }

      sendResponse({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown tool: ${toolName}` },
      });
    } catch (err) {
      sendResponse({
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        },
      });
    }
    return;
  }

  sendResponse({
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method ?? ''}` },
  });
}

/**
 * Start mcp-doctor as a zero-dependency stdio MCP server (`mcp-doctor --mcp`).
 */
export function startMcpServer(): void {
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg: JsonRpcRequest;
    try {
      msg = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      return;
    }
    void handleRequest(msg);
  });
}
