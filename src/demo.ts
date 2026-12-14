import type { DiscoveredConfig, ProbeResult } from './types.js';

export function buildDemoData(): {
  configs: DiscoveredConfig[];
  probes: ProbeResult[];
} {
  const configs: DiscoveredConfig[] = [
    {
      client: 'Claude Desktop (Demo)',
      filePath: '~/.config/Claude/claude_desktop_config.json',
      exists: true,
      servers: [
        {
          name: 'github',
          sourceFile: '~/.config/Claude/claude_desktop_config.json',
          client: 'Claude Desktop (Demo)',
          transport: 'stdio',
          command: 'npx',
          args: ['-y', '@modelcontextprotocol/server-github'],
          env: {
            GITHUB_PERSONAL_ACCESS_TOKEN: 'ghp_DemoExampleToken1234567890abcdef',
          },
          raw: {},
        },
        {
          name: 'filesystem',
          sourceFile: '~/.config/Claude/claude_desktop_config.json',
          client: 'Claude Desktop (Demo)',
          transport: 'stdio',
          command: 'npx',
          args: ['-y', '@modelcontextprotocol/server-filesystem@0.6.2', '/'],
          raw: {},
        },
        {
          name: 'internal-api',
          sourceFile: '~/.config/Claude/claude_desktop_config.json',
          client: 'Claude Desktop (Demo)',
          transport: 'http',
          url: 'http://mcp.internal.example.com/v1',
          raw: {},
        },
      ],
    },
    {
      client: 'Cursor (Project Demo)',
      filePath: './.cursor/mcp.json',
      exists: true,
      servers: [
        {
          name: 'postgres-readonly',
          sourceFile: './.cursor/mcp.json',
          client: 'Cursor (Project Demo)',
          transport: 'stdio',
          command: 'uvx',
          args: ['mcp-server-postgres==0.4.1', '--readonly'],
          env: {
            DATABASE_URL: '${DATABASE_URL}',
          },
          raw: {},
        },
      ],
    },
  ];

  const probes: ProbeResult[] = [
    {
      serverName: 'github',
      sourceFile: '~/.config/Claude/claude_desktop_config.json',
      status: 'ok',
      latencyMs: 312,
      toolCount: 26,
      estimatedTokens: 5420,
      heaviestTools: [
        { name: 'create_or_update_file', descriptionLength: 340, schemaBytes: 1840, estimatedTokens: 460 },
        { name: 'search_issues', descriptionLength: 295, schemaBytes: 1520, estimatedTokens: 380 },
        { name: 'create_pull_request', descriptionLength: 260, schemaBytes: 1360, estimatedTokens: 340 },
      ],
    },
    {
      serverName: 'filesystem',
      sourceFile: '~/.config/Claude/claude_desktop_config.json',
      status: 'ok',
      latencyMs: 145,
      toolCount: 11,
      estimatedTokens: 1680,
      heaviestTools: [
        { name: 'edit_file', descriptionLength: 240, schemaBytes: 1120, estimatedTokens: 280 },
        { name: 'directory_tree', descriptionLength: 160, schemaBytes: 640, estimatedTokens: 160 },
      ],
    },
    {
      serverName: 'postgres-readonly',
      sourceFile: './.cursor/mcp.json',
      status: 'ok',
      latencyMs: 198,
      toolCount: 3,
      estimatedTokens: 420,
      heaviestTools: [
        { name: 'query', descriptionLength: 180, schemaBytes: 760, estimatedTokens: 190 },
      ],
    },
  ];

  return { configs, probes };
}
