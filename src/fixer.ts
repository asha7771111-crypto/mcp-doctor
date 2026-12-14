import fs from 'node:fs';
import { stripJsonComments } from './discovery.js';

const SECRET_VALUE_REGEX =
  /\b(?:sk-(?:proj-|live-|test-|ant-)?[A-Za-z0-9_-]{20,}|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35})\b/;

const SENSITIVE_KEY_REGEX = /(api[_-]?key|token|secret|password|passwd|auth|credential|private[_-]?key)/i;
const PLACEHOLDER_REGEX = /^(\$\{[^}]+\}|\$[A-Z_][A-Z0-9_]*|<[^>]+>|YOUR_[A-Z0-9_]+|REPLACE_ME)$/i;

export interface FixAction {
  filePath: string;
  serverName: string;
  field: string;
  description: string;
  envVarName?: string;
}

export interface FixResult {
  filePath: string;
  backupPath?: string;
  actions: FixAction[];
  written: boolean;
}

function toEnvVarName(serverName: string, key: string): string {
  const cleanKey = key.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase();
  if (cleanKey.length >= 4 && /^[A-Z]/.test(cleanKey)) {
    return cleanKey;
  }
  const prefix = serverName.replace(/[^A-Za-z0-9]+/g, '_').toUpperCase();
  return `${prefix}_${cleanKey || 'SECRET'}`;
}

function shouldRedactValue(key: string, value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || PLACEHOLDER_REGEX.test(trimmed)) return false;
  if (SECRET_VALUE_REGEX.test(trimmed)) return true;
  if (SENSITIVE_KEY_REGEX.test(key) && trimmed.length >= 12) return true;
  return false;
}

/**
 * Safely auto-fix an MCP config JSON file:
 * - Replaces hardcoded secrets in `env` and `headers` with `${ENV_VAR}` references
 * - Upgrades non-local `http://` remote endpoints to `https://`
 * Creates a `.bak` backup before writing unless `dryRun` is true.
 */
export function fixConfigFile(filePath: string, options: { dryRun?: boolean } = {}): FixResult {
  const actions: FixAction[] = [];
  if (!fs.existsSync(filePath)) {
    return { filePath, actions, written: false };
  }

  const rawText = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(stripJsonComments(rawText)) as Record<string, unknown>;
  const container =
    (parsed.mcpServers && typeof parsed.mcpServers === 'object' && !Array.isArray(parsed.mcpServers)
      ? (parsed.mcpServers as Record<string, unknown>)
      : undefined) ??
    (parsed.servers && typeof parsed.servers === 'object' && !Array.isArray(parsed.servers)
      ? (parsed.servers as Record<string, unknown>)
      : undefined);

  if (!container) {
    return { filePath, actions, written: false };
  }

  for (const [serverName, entry] of Object.entries(container)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const srv = entry as Record<string, unknown>;

    // 1. Redact hardcoded secrets in env
    if (srv.env && typeof srv.env === 'object' && !Array.isArray(srv.env)) {
      const envObj = srv.env as Record<string, unknown>;
      for (const [k, v] of Object.entries(envObj)) {
        if (typeof v === 'string' && shouldRedactValue(k, v)) {
          const envVar = toEnvVarName(serverName, k);
          envObj[k] = `\${${envVar}}`;
          actions.push({
            filePath,
            serverName,
            field: `env.${k}`,
            description: `Replaced hardcoded secret with "\${${envVar}}"`,
            envVarName: envVar,
          });
        }
      }
    }

    // 2. Redact hardcoded secrets in headers
    if (srv.headers && typeof srv.headers === 'object' && !Array.isArray(srv.headers)) {
      const headersObj = srv.headers as Record<string, unknown>;
      for (const [k, v] of Object.entries(headersObj)) {
        if (typeof v === 'string' && shouldRedactValue(k, v)) {
          const envVar = toEnvVarName(serverName, k);
          const isBearer = /^Bearer\s+/i.test(v.trim());
          headersObj[k] = isBearer ? `Bearer \${${envVar}}` : `\${${envVar}}`;
          actions.push({
            filePath,
            serverName,
            field: `headers.${k}`,
            description: `Replaced hardcoded header credential with "${headersObj[k]}"`,
            envVarName: envVar,
          });
        }
      }
    }

    // 3. Upgrade non-local http:// URL to https://
    for (const urlKey of ['url', 'serverUrl'] as const) {
      const val = srv[urlKey];
      if (typeof val === 'string') {
        try {
          const u = new URL(val);
          const isLocal =
            u.hostname === 'localhost' ||
            u.hostname === '127.0.0.1' ||
            u.hostname === '::1' ||
            u.hostname.endsWith('.local');
          if (u.protocol === 'http:' && !isLocal) {
            u.protocol = 'https:';
            srv[urlKey] = u.toString();
            actions.push({
              filePath,
              serverName,
              field: urlKey,
              description: `Upgraded insecure remote endpoint to "${srv[urlKey]}"`,
            });
          }
        } catch {
          // ignore malformed URL
        }
      }
    }
  }

  if (actions.length === 0 || options.dryRun) {
    return { filePath, actions, written: false };
  }

  const backupPath = `${filePath}.bak`;
  fs.writeFileSync(backupPath, rawText, 'utf8');
  fs.writeFileSync(filePath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');

  return { filePath, backupPath, actions, written: true };
}
