import { auditConfigs, calculateHealthScore, SEVERITY_RANK } from './auditor.js';
import { buildDemoData } from './demo.js';
import { discoverConfigs, loadConfigFile, parseMcpConfigObject, stripJsonComments } from './discovery.js';
import { fixConfigFile, type FixAction, type FixResult } from './fixer.js';
import { MCP_TOOLS, startMcpServer } from './mcp-server.js';
import { estimateTokens, probeHttpServer, probeServer, probeStdioServer } from './probe.js';
import { formatMarkdownReport, formatShareCard, formatTerminalReport } from './reporter.js';
import { formatSarifReport } from './sarif.js';
import type { AuditFinding, DoctorReport, ProbeResult, Severity } from './types.js';

export {
  auditConfigs,
  calculateHealthScore,
  discoverConfigs,
  estimateTokens,
  fixConfigFile,
  formatMarkdownReport,
  formatShareCard,
  formatSarifReport,
  formatTerminalReport,
  loadConfigFile,
  MCP_TOOLS,
  parseMcpConfigObject,
  probeHttpServer,
  probeServer,
  probeStdioServer,
  SEVERITY_RANK,
  startMcpServer,
  stripJsonComments,
};

export type { FixAction, FixResult };
export type * from './types.js';

export interface RunDoctorOptions {
  configs?: string[];
  probe?: boolean;
  probeTimeoutMs?: number;
  demo?: boolean;
}

export async function runDoctor(options: RunDoctorOptions = {}): Promise<DoctorReport> {
  let configs;
  let probes: ProbeResult[] = [];
  let findings: AuditFinding[] = [];
  let mode: DoctorReport['mode'] = 'static';

  if (options.demo) {
    mode = 'demo';
    const demo = buildDemoData();
    configs = demo.configs;
    probes = demo.probes;
    findings = auditConfigs(configs, { skipCommandCheck: true });
  } else {
    configs = discoverConfigs(options.configs ?? []);
    findings = auditConfigs(configs);

    if (options.probe) {
      mode = 'probe';
      const allServers = configs.flatMap((c) => c.servers);
      probes = await Promise.all(
        allServers.map((s) => probeServer(s, options.probeTimeoutMs ?? 5000)),
      );
    }
  }

  // Flag bloated MCP servers discovered during live probe / demo
  for (const p of probes) {
    if (p.status === 'ok' && (p.estimatedTokens ?? 0) >= 3500) {
      findings.push({
        ruleId: 'TOK-001',
        severity: 'medium',
        serverName: p.serverName,
        sourceFile: p.sourceFile,
        title: `High tool-schema token footprint (~${(p.estimatedTokens ?? 0).toLocaleString()} tokens across ${p.toolCount ?? 0} tools)`,
        detail: `Server "${p.serverName}" injects ~${(p.estimatedTokens ?? 0).toLocaleString()} tokens of tool definitions into every LLM turn, increasing latency and context cost.`,
        remediation:
          'Disable unused tools, split large MCP servers by workflow, or enable lazy/on-demand tool loading if your client supports it.',
      });
    }
  }

  const summary: Record<Severity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
  };
  for (const f of findings) {
    summary[f.severity] += 1;
  }

  const { score, grade } = calculateHealthScore(findings);
  const serversFound = configs.reduce((acc, c) => acc + c.servers.length, 0);
  const totalEstimatedTokens = probes.reduce((acc, p) => acc + (p.estimatedTokens ?? 0), 0);

  return {
    timestamp: new Date().toISOString(),
    mode,
    score,
    grade,
    configsScanned: configs.length,
    serversFound,
    summary,
    configs,
    findings,
    probes,
    totalEstimatedTokens,
  };
}
