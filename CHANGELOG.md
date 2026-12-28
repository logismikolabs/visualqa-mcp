# Changelog

All notable changes to this project will be documented in this file.

## 0.1.0 - 2026-12-28

- Initial release of `visualqa-mcp`: stdio Model Context Protocol server (initialize with protocol version negotiation, ping, tools/list, tools/call) with `capture_page`, `verify_page`, and `diff_images` tools.
- PNG capture with Playwright and pixel diffing with pngtool, returning PASS or FAIL, the changed-pixel ratio, and image content when under the inline limit.
- Workspace-only path resolution, optional host allowlist, viewport limits, and screenshot size caps.
