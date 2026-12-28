# Security Policy

## Supported versions

Only the latest release receives security fixes.

| Version | Supported |
| --- | --- |
| 0.1.0 | Yes |
| < 0.1.0 | No |

## Reporting a vulnerability

Please **do not** open a public issue for security problems. Use
[GitHub private vulnerability reporting](https://github.com/logismikolabs/visualqa-mcp/security/advisories/new),
or email logismikolabs@gmail.com if you cannot use GitHub reporting.
You get an acknowledgement, and fixes are coordinated before any
public disclosure.

## Scope notes

`visualqa-mcp` runs as a stdio MCP server for an agent. It opens http(s)
URLs with Playwright, and reads and writes files inside the workspace set
by `VISUALQA_WORKSPACE`. Reports are welcome for issues such as paths
escaping the workspace (note that symlinks inside the workspace are not
resolved in 0.1.0), crafted MCP messages causing crashes or unbounded
resource use, oversized captures, and the URL allowlist being bypassed.

Out of scope: vulnerabilities in Chromium or Playwright, and the safety of
pages you ask the agent to open when no host allowlist is configured.
