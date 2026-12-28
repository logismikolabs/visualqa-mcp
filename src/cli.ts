#!/usr/bin/env node
import { createTools } from './tools.js';
import { McpServer, startStdioServer } from './server.js';
import { createWorkspaceConfig } from './workspace.js';

const VERSION = '0.1.0';

const config = createWorkspaceConfig();
const server = new McpServer({
  name: 'visualqa-mcp',
  version: VERSION,
  tools: createTools(config),
});

startStdioServer(server);
