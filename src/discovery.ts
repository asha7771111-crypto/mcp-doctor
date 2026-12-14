import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DiscoveredConfig, McpServerConfig, TransportType } from './types.js';

export interface CandidateConfigLocation {
  client: string;
  filePath: string;
}

export function getDefaultConfigLocations(
  homeDir = os.homedir(),
  cwd = process.cwd(),
  platform = process.platform,
): CandidateConfigLocation[] {
  const locations: CandidateConfigLocation[] = [];

  // Claude Desktop
  if (platform === 'darwin') {
    locations.push({
      client: 'Claude Desktop',
      filePath: path.join(homeDir, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'),
    });
  } else if (platform === 'win32') {
    const appData = process.env.APPDATA ?? path.join(homeDir, 'AppData', 'Roaming');
    locations.push({
      client: 'Claude Desktop',
      filePath: path.join(appData, 'Claude', 'claude_desktop_config.json'),
    });
  } else {
    locations.push({
      client: 'Claude Desktop',
      filePath: path.join(homeDir, '.config', 'Claude', 'claude_desktop_config.json'),
    });
  }

  // Claude Code (user & project)
  locations.push({
    client: 'Claude Code',
    filePath: path.join(homeDir, '.claude.json'),
  });
  locations.push({
    client: 'Project (.mcp.json)',
    filePath: path.join(cwd, '.mcp.json'),
  });

  // Cursor (global & project)
  locations.push({
    client: 'Cursor (Global)',
    filePath: path.join(homeDir, '.cursor', 'mcp.json'),
  });
  locations.push({
    client: 'Cursor (Project)',
    filePath: path.join(cwd, '.cursor', 'mcp.json'),
  });

  // Windsurf
  locations.push({
    client: 'Windsurf',
    filePath: path.join(homeDir, '.codeium', 'windsurf', 'mcp_config.json'),
  });

  // VS Code (project)
  locations.push({
    client: 'VS Code (Project)',
    filePath: path.join(cwd, '.vscode', 'mcp.json'),
  });

  // Codex / OpenAI CLI
  locations.push({
    client: 'Codex CLI',
    filePath: path.join(homeDir, '.codex', 'mcp.json'),
  });

  // Antigravity
  locations.push({
    client: 'Antigravity',
    filePath: path.join(homeDir, '.gemini', 'antigravity', 'mcp_config.json'),
  });

  return locations;
}

function inferTransport(raw: Record<string, unknown>): TransportType {
  const explicit = typeof raw.type === 'string' ? raw.type.toLowerCase() : typeof raw.transport === 'string' ? raw.transport.toLowerCase() : '';
  if (explicit === 'stdio') return 'stdio';
  if (explicit === 'sse') return 'sse';
  if (explicit === 'http' || explicit === 'streamable-http' || explicit === 'streamablehttp') return 'http';
  if (typeof raw.command === 'string') return 'stdio';
  if (typeof raw.url === 'string' || typeof raw.serverUrl === 'string') {
    const u = String(raw.url ?? raw.serverUrl);
    return u.includes('/sse') ? 'sse' : 'http';
  }
  return 'unknown';
}

function toStringRecord(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[k] = String(v);
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function toStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map((item) => String(item));
}

/**
 * Strip simple JSONC comments (`//` and `/* ... *\/`) without mangling URLs like `https://`.
 */
export function stripJsonComments(input: string): string {
  let result = '';
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];

    if (inString) {
      result += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      result += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < input.length && input[i] !== '\n') i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }

    result += ch;
    i += 1;
  }

  return result;
}

export function parseMcpConfigObject(
  parsed: unknown,
  filePath: string,
  client: string,
): McpServerConfig[] {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return [];
  }

  const root = parsed as Record<string, unknown>;
  const container =
    (root.mcpServers && typeof root.mcpServers === 'object' && !Array.isArray(root.mcpServers)
      ? (root.mcpServers as Record<string, unknown>)
      : undefined) ??
    (root.servers && typeof root.servers === 'object' && !Array.isArray(root.servers)
      ? (root.servers as Record<string, unknown>)
      : undefined);

  if (!container) {
    return [];
  }

  const servers: McpServerConfig[] = [];
  for (const [name, entry] of Object.entries(container)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const raw = entry as Record<string, unknown>;
    const urlValue =
      typeof raw.url === 'string'
        ? raw.url
        : typeof raw.serverUrl === 'string'
          ? raw.serverUrl
          : undefined;

    servers.push({
      name,
      sourceFile: filePath,
      client,
      transport: inferTransport(raw),
      command: typeof raw.command === 'string' ? raw.command : undefined,
      args: toStringArray(raw.args),
      env: toStringRecord(raw.env),
      url: urlValue,
      headers: toStringRecord(raw.headers),
      disabled: raw.disabled === true,
      raw,
    });
  }

  return servers;
}

export function loadConfigFile(filePath: string, client = 'Custom Config'): DiscoveredConfig {
  if (!fs.existsSync(filePath)) {
    return { client, filePath, exists: false, servers: [] };
  }

  try {
    const rawText = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(stripJsonComments(rawText));
    const servers = parseMcpConfigObject(parsed, filePath, client);
    return { client, filePath, exists: true, servers };
  } catch (err) {
    return {
      client,
      filePath,
      exists: true,
      parseError: err instanceof Error ? err.message : String(err),
      servers: [],
    };
  }
}

export function discoverConfigs(explicitPaths: string[] = []): DiscoveredConfig[] {
  if (explicitPaths.length > 0) {
    return explicitPaths.map((p) => loadConfigFile(path.resolve(p), 'Custom Config'));
  }

  const seen = new Set<string>();
  const discovered: DiscoveredConfig[] = [];
  for (const loc of getDefaultConfigLocations()) {
    const resolved = path.resolve(loc.filePath);
    if (seen.has(resolved)) continue;
    seen.add(resolved);

    const cfg = loadConfigFile(resolved, loc.client);
    if (cfg.exists) {
      discovered.push(cfg);
    }
  }
  return discovered;
}
