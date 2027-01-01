#!/usr/bin/env node
import {
  discoverConfigs,
  fixConfigFile,
  formatMarkdownReport,
  formatShareCard,
  formatSarifReport,
  formatTerminalReport,
  runDoctor,
  SEVERITY_RANK,
  startMcpServer,
} from './index.js';
import type { CliOptions, Severity } from './types.js';

const VERSION = '0.5.0';

const HELP_TEXT = `
mcp-doctor v${VERSION}
Diagnose, audit, and optimize your Model Context Protocol (MCP) server configurations.

USAGE
  mcp-doctor [options]

OPTIONS
  -c, --config <path>     Audit a specific MCP JSON config file (repeatable)
  -p, --probe             Probe stdio & Streamable HTTP servers for latency and token cost
      --timeout <ms>      Timeout per server probe in ms (default: 5000)
      --fix               Safely auto-fix hardcoded secrets (→ \${ENV_VAR}) and http:// URLs (writes .bak)
      --dry-run           Preview --fix changes without modifying files
      --json              Output machine-readable JSON report
      --sarif             Output SARIF 2.1.0 report for GitHub Code Scanning
      --markdown          Output Markdown summary table (great for PR comments & CI summaries)
      --card              Output a compact shareable health-check card (screenshot-friendly)
      --mcp               Run mcp-doctor itself as a stdio MCP server
      --fail-on <level>   Exit with code 1 if findings >= level (critical|high|medium|low)
      --demo              Run with realistic sample data to preview the report
      --no-color          Disable ANSI colors
  -v, --version           Print version
  -h, --help              Show this help message

EXAMPLES
  mcp-doctor
  mcp-doctor --demo
  mcp-doctor --config ./.mcp.json --probe
  mcp-doctor --config ./.mcp.json --fix --dry-run
  mcp-doctor --config ./.mcp.json --sarif > mcp-doctor.sarif
  mcp-doctor --config ./.mcp.json --fail-on high --markdown
`.trim();

const VALID_SEVERITIES = new Set<Severity>(['critical', 'high', 'medium', 'low', 'info']);

export function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    configs: [],
    probe: false,
    probeTimeoutMs: 5000,
    fix: false,
    dryRun: false,
    json: false,
    sarif: false,
    markdown: false,
    card: false,
    mcp: false,
    demo: false,
    noColor: Boolean(process.env.NO_COLOR),
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case '-h':
      case '--help':
        opts.help = true;
        break;
      case '-v':
      case '--version':
        opts.version = true;
        break;
      case '-p':
      case '--probe':
        opts.probe = true;
        break;
      case '--fix':
        opts.fix = true;
        break;
      case '--dry-run':
        opts.dryRun = true;
        break;
      case '--json':
        opts.json = true;
        break;
      case '--sarif':
        opts.sarif = true;
        break;
      case '--markdown':
        opts.markdown = true;
        break;
      case '--card':
        opts.card = true;
        break;
      case '--mcp':
        opts.mcp = true;
        break;
      case '--demo':
        opts.demo = true;
        break;
      case '--no-color':
        opts.noColor = true;
        break;
      case '-c':
      case '--config': {
        const next = argv[++i];
        if (!next) {
          throw new Error('Missing value for --config');
        }
        opts.configs.push(next);
        break;
      }
      case '--timeout': {
        const next = argv[++i];
        const parsed = Number(next);
        if (!next || !Number.isFinite(parsed) || parsed <= 0) {
          throw new Error(`Invalid --timeout value: "${next ?? ''}"`);
        }
        opts.probeTimeoutMs = parsed;
        break;
      }
      case '--fail-on': {
        const next = argv[++i]?.toLowerCase() as Severity | undefined;
        if (!next || !VALID_SEVERITIES.has(next)) {
          throw new Error('Invalid --fail-on level. Use: critical, high, medium, or low.');
        }
        opts.failOn = next;
        break;
      }
      default:
        if (arg.startsWith('-')) {
          throw new Error(`Unknown option: ${arg}`);
        }
        opts.configs.push(arg);
        break;
    }
  }

  return opts;
}

async function main(): Promise<void> {
  let opts: CliOptions;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    console.error('Run "mcp-doctor --help" for usage.');
    process.exit(2);
  }

  if (opts.help) {
    console.log(HELP_TEXT);
    return;
  }

  if (opts.version) {
    console.log(VERSION);
    return;
  }

  if (opts.mcp) {
    startMcpServer();
    return;
  }

  if (opts.fix) {
    const targets = discoverConfigs(opts.configs).filter((c) => c.exists && !c.parseError);
    const results = targets.map((c) => fixConfigFile(c.filePath, { dryRun: opts.dryRun }));
    if (opts.json) {
      console.log(JSON.stringify(results, null, 2));
      return;
    }
    const totalActions = results.reduce((sum, r) => sum + r.actions.length, 0);
    if (totalActions === 0) {
      console.log('No auto-fixable issues found.');
      return;
    }
    for (const r of results) {
      if (r.actions.length === 0) continue;
      console.log(`\n${opts.dryRun ? '[DRY RUN] ' : ''}${r.filePath}${r.backupPath ? ` (backup: ${r.backupPath})` : ''}`);
      for (const a of r.actions) {
        console.log(`  • [${a.serverName}] ${a.field}: ${a.description}`);
      }
    }
    const envVars = Array.from(
      new Set(results.flatMap((r) => r.actions.map((a) => a.envVarName).filter(Boolean))),
    );
    if (envVars.length > 0) {
      console.log('\nMake sure these environment variables are exported in your shell:');
      for (const v of envVars) {
        console.log(`  export ${v}="..."`);
      }
    }
    return;
  }

  const report = await runDoctor({
    configs: opts.configs,
    probe: opts.probe,
    probeTimeoutMs: opts.probeTimeoutMs,
    demo: opts.demo,
  });

  if (opts.sarif) {
    console.log(JSON.stringify(formatSarifReport(report, VERSION), null, 2));
  } else if (opts.card) {
    console.log(formatShareCard(report));
  } else if (opts.markdown) {
    console.log(formatMarkdownReport(report));
  } else if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatTerminalReport(report, !opts.noColor && Boolean(process.stdout.isTTY)));
  }

  if (opts.failOn) {
    const threshold = SEVERITY_RANK[opts.failOn];
    const triggered = report.findings.some((f) => SEVERITY_RANK[f.severity] >= threshold);
    if (triggered) {
      process.exit(1);
    }
  }
}

const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('cli.js') ||
    process.argv[1].endsWith('cli.ts') ||
    process.argv[1].endsWith('mcp-doctor'));

if (isDirectRun) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
