import path from 'node:path';
import type { DoctorReport, Severity } from './types.js';

const SARIF_LEVEL: Record<Severity, 'error' | 'warning' | 'note'> = {
  critical: 'error',
  high: 'error',
  medium: 'warning',
  low: 'note',
  info: 'note',
};

const SECURITY_SEVERITY: Record<Severity, string> = {
  critical: '9.5',
  high: '7.5',
  medium: '5.0',
  low: '2.5',
  info: '1.0',
};

const RULE_CATALOG: Record<string, { name: string; shortDescription: string; helpText: string }> = {
  'SEC-001': {
    name: 'HardcodedMcpCredential',
    shortDescription: 'Hardcoded secret or API key in MCP configuration',
    helpText:
      'Replace plaintext credentials in MCP JSON files with environment variable references (e.g. "${API_KEY}") or OS keychain secrets.',
  },
  'SEC-002': {
    name: 'UnpinnedMcpPackage',
    shortDescription: 'Unpinned package executed via npx/uvx/bunx/pnpx',
    helpText:
      'Pin an exact package version (e.g. "@scope/pkg@1.2.3" or "pkg==1.2.3") to prevent supply-chain drift.',
  },
  'SEC-003': {
    name: 'OverlyBroadMcpPermission',
    shortDescription: 'Overly broad filesystem path or sandbox bypass flag',
    helpText:
      'Restrict filesystem arguments to the specific project directory required and remove sandbox bypass flags.',
  },
  'SEC-004': {
    name: 'InsecureHttpMcpEndpoint',
    shortDescription: 'Unencrypted remote HTTP MCP endpoint',
    helpText: 'Switch remote MCP endpoints to HTTPS (TLS) so tool payloads and auth headers are encrypted in transit.',
  },
  'TOK-001': {
    name: 'HighMcpToolTokenFootprint',
    shortDescription: 'MCP server injects excessive tool-schema tokens',
    helpText:
      'Disable unused tools, split large MCP servers by workflow, or enable lazy/on-demand tool loading.',
  },
  'CFG-000': {
    name: 'InvalidMcpConfigJson',
    shortDescription: 'Invalid JSON syntax in MCP configuration file',
    helpText: 'Fix JSON syntax errors so MCP clients can parse the configuration.',
  },
  'CFG-001': {
    name: 'MalformedMcpUrl',
    shortDescription: 'Malformed remote MCP server URL',
    helpText: 'Provide a valid URL including scheme (e.g. "https://...").',
  },
  'CFG-002': {
    name: 'MissingMcpExecutable',
    shortDescription: 'Configured stdio command not found on PATH',
    helpText: 'Install the referenced executable or provide its absolute path.',
  },
  'CFG-003': {
    name: 'DuplicateMcpServerName',
    shortDescription: 'Duplicate MCP server name across configurations',
    helpText: 'Consolidate duplicate server definitions or use distinct names to avoid shadowing.',
  },
  'CFG-004': {
    name: 'HardcodedHomePath',
    shortDescription: 'Personal home-directory path hardcoded in MCP configuration',
    helpText:
      'Replace absolute /Users/<name>/ or /home/<name>/ paths with a relative path, ${workspaceFolder}, or an environment variable so the config works on other machines.',
  },
};

function toRelativeUri(filePath: string, cwd = process.cwd()): string {
  const rel = path.relative(cwd, filePath);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel.split(path.sep).join('/');
  }
  return filePath.split(path.sep).join('/');
}

/**
 * Format a DoctorReport as a SARIF 2.1.0 document compatible with GitHub Code Scanning.
 */
export function formatSarifReport(report: DoctorReport, version = '0.3.0'): Record<string, unknown> {
  const seenRuleIds = Array.from(new Set(report.findings.map((f) => f.ruleId))).sort();

  const rules = seenRuleIds.map((id) => {
    const meta = RULE_CATALOG[id] ?? {
      name: id,
      shortDescription: id,
      helpText: 'Review the finding details and apply the recommended remediation.',
    };
    const worstSeverity = report.findings
      .filter((f) => f.ruleId === id)
      .map((f) => f.severity)[0] ?? 'medium';

    return {
      id,
      name: meta.name,
      shortDescription: { text: meta.shortDescription },
      help: { text: meta.helpText },
      properties: {
        'security-severity': SECURITY_SEVERITY[worstSeverity],
        tags: ['mcp', 'security', 'ai-agents'],
      },
    };
  });

  const results = report.findings.map((f) => ({
    ruleId: f.ruleId,
    level: SARIF_LEVEL[f.severity],
    message: {
      text: `[${f.serverName}] ${f.title}. ${f.detail} Fix: ${f.remediation}`,
    },
    locations: [
      {
        physicalLocation: {
          artifactLocation: {
            uri: toRelativeUri(f.sourceFile),
          },
          region: {
            startLine: 1,
          },
        },
      },
    ],
  }));

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'mcp-doctor',
            version,
            informationUri: 'https://github.com/asha7771111-crypto/mcp-doctor',
            rules,
          },
        },
        results,
      },
    ],
  };
}
