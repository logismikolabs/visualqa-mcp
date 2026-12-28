import { describe, expect, it } from 'vitest';
import { McpServer } from '../src/server.js';
import type { JsonRpcResponse, ToolDefinition } from '../src/server.js';
import { evaluateDiff, formatHeuristics } from '../src/tools.js';
import {
  createWorkspaceConfig,
  resolveWorkspacePath,
  safeName,
  validateUrl,
  viewportValue,
} from '../src/workspace.js';

function makeServer(): McpServer {
  const tools: ToolDefinition[] = [
    {
      name: 'echo',
      description: 'Echo text',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
      annotations: { readOnlyHint: true },
      handler: async (args) => ({ text: `echo:${String(args.text ?? '')}` }),
    },
    {
      name: 'boom',
      description: 'Always fails',
      inputSchema: { type: 'object' },
      handler: async () => {
        throw new Error('boom');
      },
    },
  ];
  return new McpServer({ name: 'visualqa-mcp', version: '0.1.0', tools });
}

async function call(server: McpServer, message: unknown): Promise<Record<string, any> | undefined> {
  const line = await server.handleLine(JSON.stringify(message));
  return line === undefined ? undefined : (JSON.parse(line) as Record<string, any>);
}

describe('workspace safety', () => {
  const config = createWorkspaceConfig({ root: '/tmp/visualqa-workspace', allowedHosts: ['localhost', 'app.test'] });

  it('keeps paths inside the workspace', () => {
    expect(resolveWorkspacePath(config, '.visualqa/page.png')).toBe('/tmp/visualqa-workspace/.visualqa/page.png');
    expect(() => resolveWorkspacePath(config, '../outside.png')).toThrow('outside the workspace');
    expect(() => resolveWorkspacePath(config, '/etc/passwd')).toThrow('outside the workspace');
    expect(resolveWorkspacePath(config, '/tmp/visualqa-workspace/shots/a.png')).toBe('/tmp/visualqa-workspace/shots/a.png');
    expect(() => resolveWorkspacePath(config, '')).toThrow('must not be empty');
  });

  it('builds safe file names from a name or a URL', () => {
    expect(safeName('Home Page', 'https://app.test/')).toBe('home-page');
    expect(safeName(undefined, 'https://app.test/pricing')).toBe('app.test-pricing');
    expect(safeName('../../etc/passwd', 'https://app.test/')).toBe('etc-passwd');
    expect(safeName('   ', 'https://app.test/')).toBe('app.test-home');
  });

  it('validates URLs and respects the host allowlist', () => {
    expect(validateUrl('http://localhost:3000/app', config).hostname).toBe('localhost');
    expect(() => validateUrl('ftp://localhost/file', config)).toThrow('http and https');
    expect(() => validateUrl('not a url', config)).toThrow('Not a valid URL');
    expect(() => validateUrl('https://elsewhere.test/', config)).toThrow('VISUALQA_ALLOWED_HOSTS');
    const open = createWorkspaceConfig({ root: '/tmp/visualqa-workspace' });
    expect(validateUrl('https://elsewhere.test/', open).hostname).toBe('elsewhere.test');
  });

  it('clamps viewport values', () => {
    expect(viewportValue(undefined, 1280, 2000, 'viewport_width')).toBe(1280);
    expect(viewportValue(800, 800, 2000, 'viewport_width')).toBe(800);
    expect(() => viewportValue(100, 1280, 2000, 'viewport_width')).toThrow('between 200 and 2000');
    expect(() => viewportValue(3000, 1280, 2000, 'viewport_width')).toThrow('between 200 and 2000');
    expect(() => viewportValue(800.5, 1280, 2000, 'viewport_width')).toThrow('between 200 and 2000');
  });
});

describe('diff verdicts and heuristics', () => {
  it('compares a pixel diff ratio with the allowed budget', () => {
    expect(evaluateDiff(0.005, 0.01).pass).toBe(true);
    expect(evaluateDiff(0.005, 0.01).message).toContain('within');
    const failed = evaluateDiff(0.05, 0.01);
    expect(failed.pass).toBe(false);
    expect(failed.message).toContain('exceeds');
  });

  it('formats heuristic findings', () => {
    const lines = formatHeuristics(
      {
        overflowX: true,
        scrollWidth: 500,
        innerWidth: 390,
        brokenImages: ['/missing.png'],
        title: 'Example',
      },
      ['ReferenceError: x is not defined'],
    );
    expect(lines.some((line) => line.includes('horizontal overflow'))).toBe(true);
    expect(lines.some((line) => line.includes('broken image /missing.png'))).toBe(true);
    expect(lines.some((line) => line.includes('console error'))).toBe(true);
    expect(formatHeuristics({ overflowX: false, scrollWidth: 390, innerWidth: 390, brokenImages: [], title: '' }, [])).toEqual([]);
  });
});

describe('MCP protocol', () => {
  it('handles initialize with protocol version negotiation', async () => {
    const server = makeServer();
    const supported = await call(server, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
    });
    expect(supported?.result.protocolVersion).toBe('2025-03-26');
    expect(supported?.result.capabilities).toEqual({ tools: {} });
    expect(supported?.result.serverInfo).toEqual({ name: 'visualqa-mcp', version: '0.1.0' });

    const fallback = await call(server, {
      jsonrpc: '2.0',
      id: 2,
      method: 'initialize',
      params: { protocolVersion: '1999-01-01' },
    });
    expect(fallback?.result.protocolVersion).toBe('2025-06-18');
  });

  it('lists tools and runs calls', async () => {
    const server = makeServer();
    const list = await call(server, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(list?.result.tools.map((tool: any) => tool.name)).toEqual(['echo', 'boom']);
    expect(list?.result.tools[0].inputSchema).toEqual({ type: 'object', properties: { text: { type: 'string' } } });
    expect(list?.result.tools[0].annotations).toEqual({ readOnlyHint: true });
    expect(list?.result.tools[1].annotations).toBeUndefined();

    const ok = await call(server, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'echo', arguments: { text: 'hi' } },
    });
    expect(ok?.result).toEqual({ content: [{ type: 'text', text: 'echo:hi' }], isError: false });

    const failed = await call(server, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'boom' },
    });
    expect(failed?.result.isError).toBe(true);
    expect(failed?.result.content[0].text).toBe('boom');
  });

  it('returns JSON-RPC errors for bad requests, unknown tools and unknown methods', async () => {
    const server = makeServer();
    const invalid = await call(server, { jsonrpc: '2.0', id: 1, method: 'nope' });
    expect((invalid as JsonRpcResponse).error?.code).toBe(-32601);

    const tool = await call(server, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'missing' } });
    expect((tool as JsonRpcResponse).error?.code).toBe(-32602);

    const params = await call(server, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: {} });
    expect((params as JsonRpcResponse).error?.code).toBe(-32602);

    const invalidRequest = await call(server, { id: 4, method: 'ping' });
    expect((invalidRequest as JsonRpcResponse).error?.code).toBe(-32600);

    const parseError = await server.handleLine('{oops');
    expect((JSON.parse(parseError ?? '{}') as JsonRpcResponse).error?.code).toBe(-32700);
  });

  it('answers ping and ignores notifications', async () => {
    const server = makeServer();
    const ping = await call(server, { jsonrpc: '2.0', id: 1, method: 'ping' });
    expect(ping?.result).toEqual({});

    const notification = await server.handleLine(
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    );
    expect(notification).toBeUndefined();
    expect(await server.handleLine('   ')).toBeUndefined();
  });
});
