import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';

export interface ToolResult {
  text: string;
  /** Optional screenshot or diff image to return as image content. */
  imagePath?: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Optional MCP tool hints, such as readOnlyHint or destructiveHint. */
  annotations?: Record<string, unknown>;
  handler: (args: Record<string, unknown>) => Promise<ToolResult>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export interface McpServerOptions {
  name: string;
  version: string;
  tools: ToolDefinition[];
  /** Largest image file to inline as base64 image content (default 4 MB). */
  inlineImageLimit?: number;
}

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const DEFAULT_PROTOCOL_VERSION = '2025-06-18';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is string | number | null {
  return typeof value === 'string' || typeof value === 'number' || value === null;
}

/**
 * Minimal Model Context Protocol server over stdio JSON-RPC:
 * initialize, ping, tools/list, and tools/call.
 */
export class McpServer {
  private readonly options: McpServerOptions;

  constructor(options: McpServerOptions) {
    this.options = options;
  }

  private success(id: string | number | null, result: unknown): JsonRpcResponse {
    return { jsonrpc: '2.0', id, result };
  }

  private failure(id: string | number | null, code: number, message: string): JsonRpcResponse {
    return { jsonrpc: '2.0', id, error: { code, message } };
  }

  async handleMessage(message: unknown): Promise<JsonRpcResponse | undefined> {
    if (!isRecord(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      const id = isRecord(message) && isId(message.id) ? message.id : null;
      return this.failure(id, -32600, 'Invalid Request');
    }

    const hasId = 'id' in message && message.id !== undefined;
    const id = hasId && isId(message.id) ? message.id : null;
    const method = message.method;
    const params = isRecord(message.params) ? message.params : {};

    // Notifications carry no id and expect no response.
    if (!hasId) return undefined;

    try {
      switch (method) {
        case 'initialize': {
          const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : undefined;
          const protocolVersion =
            requested && SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : DEFAULT_PROTOCOL_VERSION;
          return this.success(id, {
            protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: this.options.name, version: this.options.version },
          });
        }
        case 'ping':
          return this.success(id, {});
        case 'tools/list':
          return this.success(id, {
            tools: this.options.tools.map((tool) => ({
              name: tool.name,
              description: tool.description,
              inputSchema: tool.inputSchema,
              ...(tool.annotations ? { annotations: tool.annotations } : {}),
            })),
          });
        case 'tools/call': {
          const name = params.name;
          if (typeof name !== 'string') return this.failure(id, -32602, 'tools/call needs a tool name');
          const tool = this.options.tools.find((candidate) => candidate.name === name);
          if (!tool) return this.failure(id, -32602, `Unknown tool: ${name}`);
          const args = isRecord(params.arguments) ? params.arguments : {};
          try {
            const output = await tool.handler(args);
            return this.success(id, await this.toolContent(output));
          } catch (error) {
            const text = error instanceof Error ? error.message : String(error);
            return this.success(id, { content: [{ type: 'text', text }], isError: true });
          }
        }
        default:
          return this.failure(id, -32601, `Method not found: ${method}`);
      }
    } catch (error) {
      return this.failure(id, -32603, error instanceof Error ? error.message : String(error));
    }
  }

  private async toolContent(output: ToolResult): Promise<{ content: unknown[]; isError: boolean }> {
    const content: unknown[] = [{ type: 'text', text: output.text }];
    if (output.imagePath) {
      const limit = this.options.inlineImageLimit ?? 4 * 1024 * 1024;
      try {
        const buffer = await readFile(output.imagePath);
        if (buffer.byteLength <= limit) {
          content.push({ type: 'image', data: buffer.toString('base64'), mimeType: 'image/png' });
        } else {
          content.push({
            type: 'text',
            text: `Image at ${output.imagePath} is ${buffer.byteLength} bytes, above the ${limit}-byte inline limit; open the file path instead.`,
          });
        }
      } catch {
        content.push({ type: 'text', text: `Image at ${output.imagePath} could not be read.` });
      }
    }
    return { content, isError: false };
  }

  async handleLine(line: string): Promise<string | undefined> {
    const trimmed = line.trim();
    if (trimmed === '') return undefined;
    let message: unknown;
    try {
      message = JSON.parse(trimmed) as unknown;
    } catch {
      return JSON.stringify(this.failure(null, -32700, 'Parse error'));
    }
    const response = await this.handleMessage(message);
    return response === undefined ? undefined : JSON.stringify(response);
  }
}

/** Serve newline-delimited JSON-RPC messages over stdin and stdout, in order. */
export function startStdioServer(server: McpServer): void {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let chain: Promise<void> = Promise.resolve();
  rl.on('line', (line) => {
    chain = chain
      .then(async () => {
        const response = await server.handleLine(line);
        if (response !== undefined) process.stdout.write(`${response}\n`);
      })
      .catch(() => {
        // Keep the transport alive even if a single message fails unexpectedly.
      });
  });
}
