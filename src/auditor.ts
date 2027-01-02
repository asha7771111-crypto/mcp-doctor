import fs from 'node:fs';
import path from 'node:path';
import type { AuditFinding, DiscoveredConfig, McpServerConfig, Severity } from './types.js';

const SECRET_VALUE_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'OpenAI API key', regex: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}\b/ },
  { label: 'Anthropic API key', regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/ },
  { label: 'GitHub Personal Access Token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { label: 'GitHub Fine-Grained Token', regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { label: 'AWS Access Key ID', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: 'Slack Token', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { label: 'Google API Key', regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { label: 'Bearer token', regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/i },
];

const SENSITIVE_KEY_REGEX = /(api[_-]?key|token|secret|password|passwd|auth|credential|private[_-]?key)/i;
const PLACEHOLDER_VALUE_REGEX = /^(\$\{[^}]+\}|\$[A-Z_][A-Z0-9_]*|<[^>]+>|YOUR_[A-Z0-9_]+|REPLACE_ME|changeme|example|dummy|test|todo|xxx+|\.\.\.)$/i;

const BROAD_FS_PATHS = new Set(['/', '~', '$HOME', '%USERPROFILE%', '/Users', '/home', 'C:\\', 'C:/']);

function isPlaceholder(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) return true;
  return PLACEHOLDER_VALUE_REGEX.test(trimmed);
}

function detectSecretInValue(value: string): string | undefined {
  for (const pattern of SECRET_VALUE_PATTERNS) {
    if (pattern.regex.test(value)) {
      return pattern.label;
    }
  }
  return undefined;
}

function checkPlaintextSecrets(server: McpServerConfig, findings: AuditFinding[]): void {
  const entries: Array<{ location: string; key: string; value: string }> = [];

  if (server.env) {
    for (const [k, v] of Object.entries(server.env)) {
      entries.push({ location: `env.${k}`, key: k, value: v });
    }
  }

  if (server.headers) {
    for (const [k, v] of Object.entries(server.headers)) {
      entries.push({ location: `headers.${k}`, key: k, value: v });
    }
  }

  if (server.args) {
    server.args.forEach((arg, idx) => {
      const eqIdx = arg.indexOf('=');
      if (eqIdx > 0) {
        entries.push({
          location: `args[${idx}]`,
          key: arg.slice(0, eqIdx),
          value: arg.slice(eqIdx + 1),
        });
      } else {
        entries.push({ location: `args[${idx}]`, key: '', value: arg });
      }
    });
  }

  for (const item of entries) {
    if (isPlaceholder(item.value)) continue;

    const matchedLabel = detectSecretInValue(item.value);
    if (matchedLabel) {
      findings.push({
        ruleId: 'SEC-001',
        severity: 'critical',
        serverName: server.name,
        sourceFile: server.sourceFile,
        title: `Hardcoded ${matchedLabel} in ${item.location}`,
        detail: `Plaintext credential detected inside "${item.location}". If this config is synced, backed up, or committed to Git, the key is immediately exposed.`,
        remediation:
          'Reference an environment variable (e.g. "${MY_API_KEY}") or load secrets from your OS keychain / .env file outside the MCP config.',
      });
      continue;
    }

    if (item.key && SENSITIVE_KEY_REGEX.test(item.key) && item.value.length >= 12) {
      findings.push({
        ruleId: 'SEC-001',
        severity: 'high',
        serverName: server.name,
        sourceFile: server.sourceFile,
        title: `Potential plaintext secret in ${item.location}`,
        detail: `Key "${item.key}" looks sensitive and holds a hardcoded literal value (${item.value.length} chars).`,
        remediation:
          'Avoid storing raw secrets in MCP JSON files. Use environment variable interpolation or a secret manager.',
      });
    }
  }
}

function isPinnedPackage(spec: string): boolean {
  // Ignore flags, local paths, or URLs
  if (spec.startsWith('-') || spec.startsWith('.') || spec.startsWith('/') || spec.includes('://')) {
    return true;
  }
  // Scoped npm package: @scope/pkg@1.2.3
  if (spec.startsWith('@')) {
    const slashIdx = spec.indexOf('/');
    if (slashIdx === -1) return false;
    const afterSlash = spec.slice(slashIdx + 1);
    const atIdx = afterSlash.indexOf('@');
    if (atIdx === -1) return false;
    const version = afterSlash.slice(atIdx + 1);
    return version.length > 0 && version !== 'latest' && version !== 'next';
  }
  // Unscoped npm package: pkg@1.2.3
  if (spec.includes('@')) {
    const version = spec.split('@').pop() ?? '';
    return version.length > 0 && version !== 'latest' && version !== 'next';
  }
  // Python uvx/pip: pkg==1.2.3
  if (spec.includes('==')) {
    return true;
  }
  return false;
}

function checkUnpinnedExecution(server: McpServerConfig, findings: AuditFinding[]): void {
  if (server.transport !== 'stdio' || !server.command || !server.args) return;

  const baseCmd = path.basename(server.command).toLowerCase();
  if (baseCmd !== 'npx' && baseCmd !== 'uvx' && baseCmd !== 'bunx' && baseCmd !== 'pnpx') {
    return;
  }

  // Find the first positional package argument
  const pkgArg = server.args.find((a) => !a.startsWith('-'));
  if (!pkgArg) return;

  if (!isPinnedPackage(pkgArg)) {
    findings.push({
      ruleId: 'SEC-002',
      severity: 'high',
      serverName: server.name,
      sourceFile: server.sourceFile,
      title: `Unpinned package "${pkgArg}" executed via ${baseCmd}`,
      detail: `Running "${baseCmd} ${pkgArg}" without a pinned version automatically fetches the latest registry release on startup, exposing your machine to supply-chain attacks or breaking updates.`,
      remediation:
        baseCmd === 'uvx'
          ? `Pin an exact version, e.g. "${pkgArg.replace(/@(?:latest|next)$/, '')}==1.2.3".`
          : `Pin an exact version, e.g. "${pkgArg.replace(/@(?:latest|next)$/, '')}@1.2.3".`,
    });
  }
}

function checkBroadPermissions(server: McpServerConfig, findings: AuditFinding[]): void {
  const args = server.args ?? [];
  const joined = `${server.command ?? ''} ${args.join(' ')}`.toLowerCase();

  for (const arg of args) {
    const trimmed = arg.trim();
    if (BROAD_FS_PATHS.has(trimmed)) {
      findings.push({
        ruleId: 'SEC-003',
        severity: 'high',
        serverName: server.name,
        sourceFile: server.sourceFile,
        title: `Overly broad filesystem path "${trimmed}"`,
        detail: `Server "${server.name}" is granted access to "${trimmed}", which can expose sensitive system files, SSH keys, or credentials to prompt-injection attacks.`,
        remediation: 'Restrict filesystem arguments to the specific project directory required.',
      });
      break;
    }
  }

  if (
    (joined.includes('--allow-all') || joined.includes('--no-sandbox') || joined.includes('--dangerously')) &&
    server.transport === 'stdio'
  ) {
    findings.push({
      ruleId: 'SEC-003',
      severity: 'high',
      serverName: server.name,
      sourceFile: server.sourceFile,
      title: 'Sandbox or permission bypass flag enabled',
      detail: `Server "${server.name}" uses an unrestricted flag in its launch arguments.`,
      remediation: 'Remove permissive bypass flags unless strictly needed in an isolated container.',
    });
  }
}

function checkInsecureTransport(server: McpServerConfig, findings: AuditFinding[]): void {
  if (!server.url) return;
  try {
    const parsed = new URL(server.url);
    const isLocal =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1' ||
      parsed.hostname.endsWith('.local');

    if (parsed.protocol === 'http:' && !isLocal) {
      findings.push({
        ruleId: 'SEC-004',
        severity: 'medium',
        serverName: server.name,
        sourceFile: server.sourceFile,
        title: `Unencrypted HTTP endpoint (${parsed.hostname})`,
        detail: `Remote MCP server "${server.url}" uses plain HTTP, exposing tool inputs, outputs, and auth headers on the network.`,
        remediation: 'Switch the remote MCP endpoint to HTTPS (TLS).',
      });
    }
  } catch {
    findings.push({
      ruleId: 'CFG-001',
      severity: 'medium',
      serverName: server.name,
      sourceFile: server.sourceFile,
      title: `Malformed server URL "${server.url}"`,
      detail: 'The configured MCP server URL could not be parsed as a valid URL.',
      remediation: 'Verify the URL includes a valid scheme (e.g. "https://...").',
    });
  }
}

function commandExistsOnPath(command: string): boolean {
  if (command.includes('/') || command.includes('\\')) {
    return fs.existsSync(command);
  }
  const pathEnv = process.env.PATH ?? '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${command}${ext}`);
      if (fs.existsSync(candidate)) {
        return true;
      }
    }
  }
  return false;
}

function checkCommandAvailability(server: McpServerConfig, findings: AuditFinding[]): void {
  if (server.transport !== 'stdio' || !server.command || server.disabled) return;
  if (!commandExistsOnPath(server.command)) {
    findings.push({
      ruleId: 'CFG-002',
      severity: 'medium',
      serverName: server.name,
      sourceFile: server.sourceFile,
      title: `Command "${server.command}" not found on PATH`,
      detail: `MCP server "${server.name}" references executable "${server.command}", which does not exist in the current PATH or filesystem.`,
      remediation: `Install "${server.command}" or provide its absolute path in the MCP configuration.`,
    });
  }
}

const HOME_PATH_REGEX = /(?:^|[\s"'=:(])(\/(?:Users|home)\/[^/\s"']+\/|[A-Za-z]:\\Users\\[^\\\s"']+\\)/;

function checkHardcodedHomePaths(server: McpServerConfig, findings: AuditFinding[]): void {
  const values: Array<{ location: string; value: string }> = [];
  if (server.command) values.push({ location: 'command', value: server.command });
  (server.args ?? []).forEach((arg, idx) => values.push({ location: `args[${idx}]`, value: arg }));
  if (server.env) {
    for (const [k, v] of Object.entries(server.env)) values.push({ location: `env.${k}`, value: v });
  }
  for (const item of values) {
    const match = HOME_PATH_REGEX.exec(item.value);
    if (match) {
      findings.push({
        ruleId: 'CFG-004',
        severity: 'high',
        serverName: server.name,
        sourceFile: server.sourceFile,
        title: `Hardcoded personal home path in ${item.location}`,
        detail: `"${item.location}" contains "${match[1]}...", a path tied to one person's machine. Anyone else cloning this config gets a broken server, and the username leaks if the file is committed.`,
        remediation:
          'Use a relative path, ${workspaceFolder}, or an environment variable instead of an absolute home-directory path.',
      });
      return;
    }
  }
}

export function auditConfigs(
  configs: DiscoveredConfig[],
  options: { skipCommandCheck?: boolean } = {},
): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const seenServerNames = new Map<string, string>();

  for (const cfg of configs) {
    if (cfg.parseError) {
      findings.push({
        ruleId: 'CFG-000',
        severity: 'high',
        serverName: '(config file)',
        sourceFile: cfg.filePath,
        title: 'Invalid JSON syntax in MCP config',
        detail: cfg.parseError,
        remediation: 'Fix the JSON syntax error so MCP clients can load this configuration.',
      });
      continue;
    }

    for (const server of cfg.servers) {
      const prevFile = seenServerNames.get(server.name);
      if (prevFile && prevFile !== server.sourceFile) {
        findings.push({
          ruleId: 'CFG-003',
          severity: 'low',
          serverName: server.name,
          sourceFile: server.sourceFile,
          title: `Duplicate MCP server name "${server.name}" across configs`,
          detail: `Server "${server.name}" is defined in both "${prevFile}" and "${server.sourceFile}". Overlapping configs can cause unexpected tool shadowing or double token usage.`,
          remediation: 'Consolidate duplicate server entries or use distinct names.',
        });
      } else {
        seenServerNames.set(server.name, server.sourceFile);
      }

      checkPlaintextSecrets(server, findings);
      checkUnpinnedExecution(server, findings);
      checkBroadPermissions(server, findings);
      checkInsecureTransport(server, findings);
      checkHardcodedHomePaths(server, findings);
      if (!options.skipCommandCheck) {
        checkCommandAvailability(server, findings);
      }
    }
  }

  return findings;
}

const SEVERITY_PENALTY: Record<Severity, number> = {
  critical: 25,
  high: 15,
  medium: 7,
  low: 3,
  info: 0,
};

export function calculateHealthScore(findings: AuditFinding[]): {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
} {
  let score = 100;
  for (const f of findings) {
    score -= SEVERITY_PENALTY[f.severity];
  }
  score = Math.max(0, Math.min(100, score));

  const grade =
    score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 65 ? 'C' : score >= 50 ? 'D' : 'F';

  return { score, grade };
}

export const SEVERITY_RANK: Record<Severity, number> = {
  info: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};
