export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export type TransportType = 'stdio' | 'http' | 'sse' | 'unknown';

export interface McpServerConfig {
  name: string;
  sourceFile: string;
  client: string;
  transport: TransportType;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  disabled?: boolean;
  raw: Record<string, unknown>;
}

export interface DiscoveredConfig {
  client: string;
  filePath: string;
  exists: boolean;
  parseError?: string;
  servers: McpServerConfig[];
}

export interface AuditFinding {
  ruleId: string;
  severity: Severity;
  serverName: string;
  sourceFile: string;
  title: string;
  detail: string;
  remediation: string;
}

export interface ProbedTool {
  name: string;
  descriptionLength: number;
  schemaBytes: number;
  estimatedTokens: number;
}

export interface ProbeResult {
  serverName: string;
  sourceFile: string;
  status: 'ok' | 'timeout' | 'error' | 'skipped';
  latencyMs?: number;
  toolCount?: number;
  estimatedTokens?: number;
  heaviestTools?: ProbedTool[];
  errorMessage?: string;
}

export interface DoctorReport {
  timestamp: string;
  mode: 'static' | 'probe' | 'demo';
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  configsScanned: number;
  serversFound: number;
  summary: Record<Severity, number>;
  configs: DiscoveredConfig[];
  findings: AuditFinding[];
  probes: ProbeResult[];
  totalEstimatedTokens: number;
}

export interface CliOptions {
  configs: string[];
  probe: boolean;
  probeTimeoutMs: number;
  fix: boolean;
  dryRun: boolean;
  json: boolean;
  sarif: boolean;
  markdown: boolean;
  card: boolean;
  mcp: boolean;
  demo: boolean;
  noColor: boolean;
  failOn?: Severity;
  help: boolean;
  version: boolean;
}
