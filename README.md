<p align="center">
  <img src="./assets/social-preview.svg" alt="visualqa-mcp by Logismiko Labs: visual verification for coding agents over MCP" width="100%" />
</p>

# visualqa-mcp

> MCP server that lets coding agents verify their own UI changes: capture a page, diff against a baseline, run quick visual heuristics, and return a concise finding list with a screenshot inside the workspace.

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-7.0-3178C6?logo=typescript&logoColor=white" alt="TypeScript 7.0" />
  <img src="https://img.shields.io/badge/Playwright-1.66-2EAD33?logo=playwright&logoColor=white" alt="Playwright 1.66" />
  <img src="https://img.shields.io/badge/MCP-stdio-334155" alt="MCP over stdio" />
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A520-339933?logo=node.js&logoColor=white" alt="Node.js >= 20" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-0D9488" alt="License: MIT" /></a>
  <a href="https://github.com/logismikolabs"><img src="https://img.shields.io/badge/by-Logismiko_Labs-0B1220?logo=github&logoColor=2DD4BF" alt="by Logismiko Labs" /></a>
  <a href="https://github.com/logismikolabs/visualqa-mcp/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/logismikolabs/visualqa-mcp/ci.yml?branch=main" alt="CI" /></a>
  <a href="https://www.npmjs.com/package/@logismikolabs/visualqa-mcp"><img src="https://img.shields.io/npm/v/@logismikolabs/visualqa-mcp?label=npm" alt="npm version" /></a>
  <a href="https://github.com/logismikolabs/visualqa-mcp/releases"><img src="https://img.shields.io/github/v/release/logismikolabs/visualqa-mcp" alt="Latest release" /></a>
</p>

<p align="center">
  <a href="https://logismikolabs.github.io/visualqa-mcp/"><img src="https://img.shields.io/badge/Documentation-334155?style=for-the-badge" alt="Documentation" /></a>
  <a href="#connect-an-agent"><img src="https://img.shields.io/badge/Connect_an_Agent-0F766E?style=for-the-badge" alt="Connect an Agent" /></a>
  <a href="#tools"><img src="https://img.shields.io/badge/Tools-334155?style=for-the-badge" alt="Tools" /></a>
  <a href="#library"><img src="https://img.shields.io/badge/Library-334155?style=for-the-badge" alt="Library" /></a>
</p>

`visualqa-mcp` is a Model Context Protocol server over stdio. It wraps Playwright and [`pngtool`](https://github.com/logismikolabs/pngtool) so an agent can check what its changes did to a rendered page: take a screenshot, compare it with the committed baseline, and read a short report (`PASS` or `FAIL`) plus the diff image. Path handling is confined to the workspace and capped by size; URLs can be restricted to an allowlist.

## Tools

| Tool | What it does |
| --- | --- |
| `capture_page` | Opens an http(s) URL, saves a PNG under `.visualqa/` in the workspace, and reports page heuristics: horizontal overflow, broken images, console errors |
| `verify_page` | Captures the page, compares it with its baseline using pngtool pixel diffing (default budget 1% changed pixels, default per-channel threshold 10), and returns `PASS` or `FAIL` plus the diff image. Creates the baseline when none exists, and replaces it when `update_baseline` is true |
| `diff_images` | Diffs two PNG files already in the workspace, writes a highlighted diff image, and returns the ratio and verdict |

Screenshot and diff images are returned both as a workspace path and as inline image content when they are under the inline limit (4 MB by default).

## Installation

Install from npm (Playwright and pngtool come from their registries), then install Chromium once:

```bash
npm install -g @logismikolabs/visualqa-mcp
npx playwright install chromium
```

Or run it without installing it globally:

```bash
npx -y @logismikolabs/visualqa-mcp
```

Or run directly from source:

```bash
git clone https://github.com/logismikolabs/visualqa-mcp.git
cd visualqa-mcp
npm install
npx playwright install chromium
npm run build
```

The package publishes a `visualqa-mcp` bin when installed.

## Connect an agent

Claude Desktop, Claude Code, Cursor, and other MCP clients take a server entry like this. Set `VISUALQA_WORKSPACE` to the project the agent may read and write screenshots in:

```json
{
  "mcpServers": {
    "visualqa": {
      "command": "node",
      "args": ["/absolute/path/to/visualqa-mcp/dist/cli.js"],
      "env": {
        "VISUALQA_WORKSPACE": "/absolute/path/to/your/project"
      }
    }
  }
}
```

After installing the package from npm, `npx -y @logismikolabs/visualqa-mcp` can replace the `node ...` command.

## Configuration

| Environment variable | Default | Meaning |
| --- | --- | --- |
| `VISUALQA_WORKSPACE` | current directory | Workspace root; every path argument must resolve inside it |
| `VISUALQA_ALLOWED_HOSTS` | any host | Comma-separated hostnames the server may open, for example `localhost,127.0.0.1` |
| `VISUALQA_MAX_BYTES` | `10485760` (10 MB) | Maximum screenshot size; larger captures are deleted and reported as an error |
| `VISUALQA_MAX_VIEWPORT_WIDTH` | `2000` | Maximum viewport width |
| `VISUALQA_MAX_VIEWPORT_HEIGHT` | `4000` | Maximum viewport height |

Screenshots are written to `.visualqa/<name>.png`, baselines to `.visualqa/<name>.baseline.png`, current captures to `.visualqa/<name>.current.png`, and diffs to `.visualqa/<name>.diff.png`. The name defaults to a slug built from the URL and can be set with the `name` argument. Add `.visualqa/` to `.gitignore` except for the baseline files you want to commit.

## Library

```ts
import { McpServer, createTools, createWorkspaceConfig } from '@logismikolabs/visualqa-mcp';

const config = createWorkspaceConfig({ root: process.cwd() });
const server = new McpServer({ name: 'visualqa-mcp', version: '0.1.0', tools: createTools(config) });
const response = await server.handleLine(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }));
```

Exports: `McpServer`, `startStdioServer`, `createTools`, `createWorkspaceConfig`, `resolveWorkspacePath`, `safeName`, `validateUrl`, `viewportValue`, `evaluateDiff`, `formatHeuristics`, plus the `ToolDefinition`, `ToolResult`, `JsonRpcResponse`, and `WorkspaceConfig` types.

## Limits, stated plainly

- **Pixel diffs are not semantic.** Any change inside the viewport changes pixels; animations, fonts loading late, and third-party widgets can cause false failures. Wait for the page to settle or raise `max_diff_ratio`.
- **Images must match in size.** Two screenshots of different dimensions, or 16-bit or interlaced PNGs, are reported as not comparable.
- **Heuristics are shallow by design.** Overflow is measured on `document.documentElement.scrollWidth` against the viewport, broken images are `<img>` elements with `naturalWidth === 0`, and console errors are whatever appeared between navigation and capture. There is no DOM diff, no accessibility audit (use `a11ycheck`), and no click-through.
- **Navigation is a single page load.** The server waits for `networkidle` and captures; it does not click, type, sign in, or scroll to trigger lazy content.
- **Files stay in the workspace.** Paths that resolve outside `VISUALQA_WORKSPACE` are rejected. Symlinks are not resolved, so a symlink inside the workspace can point elsewhere.
- **The URL allowlist is opt-in.** Without `VISUALQA_ALLOWED_HOSTS`, localhost and any other http(s) host can be opened; set the variable when the agent should only reach a dev server.
- **One request at a time.** Stdio messages are handled in order; a slow capture delays the next tool call.

## Ecosystem

- [Documentation site](https://logismikolabs.github.io/visualqa-mcp/): features, workflow, and quick start.
- [pngtool](https://github.com/logismikolabs/pngtool): the zero-dependency PNG primitives behind the pixel diffing.
- Writing: [AI agent architecture](https://logismikolabs.com/writing/ai-agent-architecture.html) and [Visual QA with screencheck](https://logismikolabs.com/writing/visual-qa-with-screencheck.html).
- [Logismiko Labs](https://github.com/logismikolabs): the other open-source tools and standards from this studio.
- Need help fixing what the audit finds? See [Logismiko Labs services](https://logismikolabs.com/#services).

## Development

```bash
npm run typecheck
npm run typecheck:tests
npm run build
npm test
```

## Changelog

See [CHANGELOG.md](./CHANGELOG.md) for release history.

## License

MIT © [logismikolabs](https://github.com/logismikolabs)

---

<p align="center">
  <a href="https://github.com/logismikolabs">
    <img src="./assets/logismikolabs.jpg" alt="Logismiko Labs: Measured tools for shipping software." width="560" />
  </a>
</p>
<p align="center">
  Built and maintained by <a href="https://github.com/logismikolabs"><strong>Logismiko Labs</strong></a> · <a href="mailto:logismikolabs@gmail.com">logismikolabs@gmail.com</a>
</p>
