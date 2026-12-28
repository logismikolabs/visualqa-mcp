# Contributing to visualqa-mcp

Thank you for your interest in contributing to `visualqa-mcp`!

## Development Setup

1. Ensure Node.js `>= 20.11.0` is installed.
2. Run:

```bash
npm install
npx playwright install chromium
npm run typecheck
npm run typecheck:tests
npm run build
npm test
```

## Adding a Feature or Fix

- **MCP protocol:** message handling lives in `src/server.ts`; keep responses newline-delimited JSON-RPC and keep handler errors inside `isError` tool results rather than crashing the transport.
- **Workspace guards:** path confinement, URL validation, and file-name handling live in `src/workspace.ts`. Any new tool that touches the filesystem must go through `resolveWorkspacePath`.
- **Tools:** capture, verify, and diff handlers live in `src/tools.ts`. The `pageHeuristics` function is serialised into the browser by Playwright, so it must stay self-contained.
- **Docs site:** update `docs/index.html` when tools or configuration change; keep version strings and install commands in sync with `package.json` and the latest GitHub Release.
- **Style:** never use em dashes (`U+2014`) in prose, comments, or documentation. Always run `npm run typecheck`, `npm run build`, and `npm test` before opening a PR.
