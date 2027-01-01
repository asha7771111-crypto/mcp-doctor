import type { AuditFinding, DoctorReport, Severity } from './types.js';

interface Palette {
  reset: string;
  bold: string;
  dim: string;
  red: string;
  yellow: string;
  green: string;
  cyan: string;
  magenta: string;
  white: string;
}

function makePalette(useColor: boolean): Palette {
  if (!useColor) {
    return {
      reset: '',
      bold: '',
      dim: '',
      red: '',
      yellow: '',
      green: '',
      cyan: '',
      magenta: '',
      white: '',
    };
  }
  return {
    reset: '\x1b[0m',
    bold: '\x1b[1m',
    dim: '\x1b[2m',
    red: '\x1b[31m',
    yellow: '\x1b[33m',
    green: '\x1b[32m',
    cyan: '\x1b[36m',
    magenta: '\x1b[35m',
    white: '\x1b[37m',
  };
}

function badge(severity: Severity, c: Palette): string {
  switch (severity) {
    case 'critical':
      return `${c.bold}${c.red}[CRITICAL]${c.reset}`;
    case 'high':
      return `${c.red}[HIGH]${c.reset}`;
    case 'medium':
      return `${c.yellow}[MEDIUM]${c.reset}`;
    case 'low':
      return `${c.cyan}[LOW]${c.reset}`;
    case 'info':
      return `${c.dim}[INFO]${c.reset}`;
  }
}

function scoreColor(score: number, c: Palette): string {
  if (score >= 85) return c.green;
  if (score >= 65) return c.yellow;
  return c.red;
}

function progressBar(score: number, width = 20): string {
  const filled = Math.round((score / 100) * width);
  return '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled));
}

export function formatTerminalReport(report: DoctorReport, useColor = true): string {
  const c = makePalette(useColor);
  const lines: string[] = [];

  lines.push('');
  lines.push(`${c.bold}${c.cyan}🩺 mcp-doctor${c.reset} ${c.dim}— MCP Security, Config & Token Budget Diagnostics${c.reset}`);
  lines.push(`${c.dim}${'─'.repeat(66)}${c.reset}`);

  const sc = scoreColor(report.score, c);
  lines.push(
    `  Health Score : ${c.bold}${sc}${report.score}/100 (Grade ${report.grade})${c.reset}  ${sc}${progressBar(report.score)}${c.reset}`,
  );
  lines.push(
    `  Scope        : ${report.configsScanned} config(s) scanned · ${report.serversFound} MCP server(s) found · mode=${report.mode}`,
  );
  lines.push(
    `  Findings     : ${c.red}${report.summary.critical} critical${c.reset} · ${c.red}${report.summary.high} high${c.reset} · ${c.yellow}${report.summary.medium} medium${c.reset} · ${c.cyan}${report.summary.low} low${c.reset}`,
  );
  if (report.totalEstimatedTokens > 0) {
    const tokenColor = report.totalEstimatedTokens > 8000 ? c.red : report.totalEstimatedTokens > 4000 ? c.yellow : c.green;
    lines.push(
      `  Context Cost : ${c.bold}${tokenColor}~${report.totalEstimatedTokens.toLocaleString()} tokens${c.reset} ${c.dim}injected per turn by probed MCP tool schemas${c.reset}`,
    );
  }
  lines.push(`${c.dim}${'─'.repeat(66)}${c.reset}`);

  // Discovered Configs
  if (report.configs.length === 0) {
    lines.push('');
    lines.push(`  ${c.yellow}No MCP configuration files were found in default locations.${c.reset}`);
    lines.push(`  ${c.dim}Tip: Pass --config <path> to audit a specific file, or run --demo to preview a sample report.${c.reset}`);
  } else {
    lines.push('');
    lines.push(`${c.bold}📂 Discovered Configurations${c.reset}`);
    for (const cfg of report.configs) {
      const status = cfg.parseError
        ? `${c.red}parse error${c.reset}`
        : `${c.green}${cfg.servers.length} server(s)${c.reset}`;
      lines.push(`  • ${c.bold}${cfg.client}${c.reset} (${status}) ${c.dim}${cfg.filePath}${c.reset}`);
    }
  }

  // Probe Results
  if (report.probes.length > 0) {
    lines.push('');
    lines.push(`${c.bold}⚡ Live Probe & Token Footprint${c.reset}`);
    for (const p of report.probes) {
      if (p.status === 'ok') {
        const tok = p.estimatedTokens ?? 0;
        const tokColor = tok > 3000 ? c.red : tok > 1500 ? c.yellow : c.green;
        lines.push(
          `  • ${c.bold}${p.serverName}${c.reset} ${c.green}OK${c.reset} (${p.latencyMs}ms) — ${p.toolCount} tool(s), ${tokColor}~${tok.toLocaleString()} tokens${c.reset}`,
        );
        if (p.heaviestTools && p.heaviestTools.length > 0) {
          const top = p.heaviestTools
            .slice(0, 3)
            .map((t) => `${t.name} (~${t.estimatedTokens}t)`)
            .join(', ');
          lines.push(`    ${c.dim}Heaviest tools: ${top}${c.reset}`);
        }
      } else if (p.status === 'skipped') {
        lines.push(`  • ${c.bold}${p.serverName}${c.reset} ${c.dim}SKIPPED — ${p.errorMessage}${c.reset}`);
      } else {
        lines.push(
          `  • ${c.bold}${p.serverName}${c.reset} ${c.red}${p.status.toUpperCase()}${c.reset} — ${p.errorMessage}`,
        );
      }
    }
  }

  // Findings
  lines.push('');
  if (report.findings.length === 0) {
    lines.push(`${c.green}${c.bold}✅ No issues found! Your MCP configuration looks healthy.${c.reset}`);
  } else {
    lines.push(`${c.bold}🔍 Audit Findings (${report.findings.length})${c.reset}`);
    const order: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
    const sorted: AuditFinding[] = [...report.findings].sort(
      (a, b) => order[a.severity] - order[b.severity],
    );

    for (const f of sorted) {
      lines.push('');
      lines.push(`  ${badge(f.severity, c)} ${c.bold}${f.ruleId}${c.reset} · ${c.magenta}${f.serverName}${c.reset} — ${f.title}`);
      lines.push(`    ${c.dim}${f.detail}${c.reset}`);
      lines.push(`    ${c.green}Fix:${c.reset} ${f.remediation}`);
    }
  }

  lines.push('');
  lines.push(
    `${c.dim}Found something unexpected? Tell us: https://github.com/asha7771111-crypto/mcp-doctor/issues${c.reset}`,
  );
  lines.push(`${c.dim}Share your result: mcp-doctor --card${c.reset}`);
  lines.push('');
  return lines.join('\n');
}

export function formatShareCard(report: DoctorReport): string {
  const width = 72;
  const line = (s = '') => `│ ${s.padEnd(width - 2).slice(0, width - 2)} │`;
  const lines: string[] = [];
  lines.push(`╭${'─'.repeat(width)}╮`);
  lines.push(line('🩺 mcp-doctor — MCP config health check'));
  lines.push(`├${'─'.repeat(width)}┤`);
  lines.push(line(`Health Score  ${report.score}/100 (Grade ${report.grade})  ${progressBar(report.score)}`));
  lines.push(line(`Servers       ${report.serversFound} across ${report.configsScanned} config(s)`));
  lines.push(
    line(
      `Findings      ${report.summary.critical} critical · ${report.summary.high} high · ${report.summary.medium} medium · ${report.summary.low} low`,
    ),
  );
  if (report.totalEstimatedTokens > 0) {
    lines.push(line(`Context cost  ~${report.totalEstimatedTokens.toLocaleString()} tokens/turn (probed schemas)`));
  }
  const order: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
  const top = [...report.findings].sort((a, b) => order[a.severity] - order[b.severity]).slice(0, 3);
  if (top.length > 0) {
    lines.push(line(''));
    lines.push(line('Top issues:'));
    for (const f of top) {
      lines.push(line(`• [${f.severity.toUpperCase()}] ${f.serverName}: ${f.title}`));
    }
  } else {
    lines.push(line(''));
    lines.push(line('✅ No issues found. Configuration looks healthy.'));
  }
  lines.push(`├${'─'.repeat(width)}┤`);
  lines.push(line('npx @asha7771111/mcp-doctor --card'));
  lines.push(line('Unexpected finding? github.com/asha7771111-crypto/mcp-doctor/issues'));
  lines.push(`╰${'─'.repeat(width)}╯`);
  return lines.join('\n');
}

export function formatMarkdownReport(report: DoctorReport): string {
  const lines: string[] = [];
  lines.push('## 🩺 mcp-doctor Audit Report');
  lines.push('');
  lines.push(
    `**Health Score:** \`${report.score}/100\` (**Grade ${report.grade}**) · **Configs:** ${report.configsScanned} · **Servers:** ${report.serversFound} · **Mode:** \`${report.mode}\``,
  );
  lines.push(
    `**Findings:** ${report.summary.critical} critical · ${report.summary.high} high · ${report.summary.medium} medium · ${report.summary.low} low`,
  );
  if (report.totalEstimatedTokens > 0) {
    lines.push(
      `**Estimated Context Cost:** ~${report.totalEstimatedTokens.toLocaleString()} tokens/turn across probed MCP servers`,
    );
  }
  lines.push('');

  if (report.findings.length === 0) {
    lines.push('✅ **No issues found.** Your MCP configuration looks healthy.');
    lines.push('');
    return lines.join('\n');
  }

  lines.push('| Severity | Rule | Server | Issue | Fix |');
  lines.push('| --- | --- | --- | --- | --- |');
  const order: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
  const sorted = [...report.findings].sort((a, b) => order[a.severity] - order[b.severity]);
  for (const f of sorted) {
    const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
    lines.push(
      `| **${f.severity.toUpperCase()}** | \`${f.ruleId}\` | \`${esc(f.serverName)}\` | ${esc(f.title)} | ${esc(f.remediation)} |`,
    );
  }
  lines.push('');
  return lines.join('\n');
}
