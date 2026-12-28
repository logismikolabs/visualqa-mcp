import { copyFile, mkdir, rm, stat } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { chromium } from 'playwright';
import { comparePngImages, inspectImage } from 'pngtool';
import type { ToolDefinition, ToolResult } from './server.js';
import { resolveWorkspacePath, safeName, validateUrl, viewportValue } from './workspace.js';
import type { WorkspaceConfig } from './workspace.js';

interface PageHeuristics {
  overflowX: boolean;
  scrollWidth: number;
  innerWidth: number;
  brokenImages: string[];
  title: string;
}

interface CaptureResult {
  heuristics: PageHeuristics;
  consoleErrors: string[];
}

/**
 * Runs inside the page; must stay self-contained because Playwright serialises
 * it into the browser.
 */
function pageHeuristics(): PageHeuristics {
  const brokenImages: string[] = [];
  for (const img of Array.from(document.querySelectorAll('img'))) {
    if (img.complete && img.naturalWidth === 0) brokenImages.push(img.getAttribute('src') ?? '(no src)');
  }
  return {
    overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    brokenImages: brokenImages.slice(0, 10),
    title: document.title,
  };
}

function requireString(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Argument "${key}" must be a non-empty string`);
  }
  return value;
}

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function optionalNumber(args: Record<string, unknown>, key: string): number | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Argument "${key}" must be a number`);
  }
  return value;
}

/** Compare a measured pixel diff ratio against the allowed budget. */
export function evaluateDiff(diffRatio: number, maxDiffRatio: number): { pass: boolean; message: string } {
  const pct = (diffRatio * 100).toFixed(2);
  const maxPct = (maxDiffRatio * 100).toFixed(2);
  const pass = diffRatio <= maxDiffRatio + 1e-9;
  return {
    pass,
    message: pass
      ? `pixel diff ${pct}% is within the ${maxPct}% budget`
      : `pixel diff ${pct}% exceeds the ${maxPct}% budget`,
  };
}

export function formatHeuristics(heuristics: PageHeuristics, consoleErrors: string[]): string[] {
  const lines: string[] = [];
  if (heuristics.overflowX) {
    lines.push(
      `Finding: horizontal overflow (scrollWidth ${heuristics.scrollWidth}px vs viewport ${heuristics.innerWidth}px)`,
    );
  }
  for (const src of heuristics.brokenImages) lines.push(`Finding: broken image ${src}`);
  for (const error of consoleErrors) lines.push(`Finding: console error: ${error}`);
  return lines;
}

async function captureUrl(
  url: string,
  outputPath: string,
  width: number,
  height: number,
  fullPage: boolean,
): Promise<CaptureResult> {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 200));
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message.slice(0, 200)));

    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
    const heuristics = await page.evaluate(pageHeuristics);
    await mkdir(dirname(outputPath), { recursive: true });
    await page.screenshot({ path: outputPath, fullPage });
    return { heuristics, consoleErrors: consoleErrors.slice(0, 10) };
  } finally {
    await browser.close();
  }
}

async function enforceSizeLimit(config: WorkspaceConfig, file: string): Promise<void> {
  const info = await stat(file);
  if (info.size > config.maxBytes) {
    await rm(file, { force: true });
    throw new Error(
      `Screenshot is ${info.size} bytes, above the ${config.maxBytes}-byte limit; lower the viewport or set VISUALQA_MAX_BYTES`,
    );
  }
}

async function capturePage(config: WorkspaceConfig, args: Record<string, unknown>): Promise<ToolResult> {
  const parsedUrl = validateUrl(requireString(args, 'url'), config);
  const width = viewportValue(args.viewport_width, 1280, config.maxViewportWidth, 'viewport_width');
  const height = viewportValue(args.viewport_height, 800, config.maxViewportHeight, 'viewport_height');
  const fullPage = args.full_page !== false;
  const name = safeName(optionalString(args, 'name'), parsedUrl.href);
  const outputPath = resolveWorkspacePath(config, join('.visualqa', `${name}.png`));

  const { heuristics, consoleErrors } = await captureUrl(parsedUrl.href, outputPath, width, height, fullPage);
  await enforceSizeLimit(config, outputPath);
  const metadata = await inspectImage(outputPath);

  const lines = [
    `Captured ${parsedUrl.href} at ${width}x${height}${fullPage ? ' (full page)' : ''}`,
    `File: ${relative(config.root, outputPath)} (${metadata.width}x${metadata.height}, ${metadata.byteLength} bytes)`,
    `Title: ${heuristics.title || '(no title)'}`,
    ...formatHeuristics(heuristics, consoleErrors),
  ];
  return { text: lines.join('\n'), imagePath: outputPath };
}

async function fileExists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

async function verifyPage(config: WorkspaceConfig, args: Record<string, unknown>): Promise<ToolResult> {
  const parsedUrl = validateUrl(requireString(args, 'url'), config);
  const width = viewportValue(args.viewport_width, 1280, config.maxViewportWidth, 'viewport_width');
  const height = viewportValue(args.viewport_height, 800, config.maxViewportHeight, 'viewport_height');
  const fullPage = args.full_page !== false;
  const maxDiffRatio = optionalNumber(args, 'max_diff_ratio') ?? 0.01;
  if (maxDiffRatio < 0 || maxDiffRatio > 1) throw new Error('max_diff_ratio must be between 0 and 1');
  const threshold = optionalNumber(args, 'threshold') ?? 10;
  if (!Number.isInteger(threshold) || threshold < 0 || threshold > 255) {
    throw new Error('threshold must be an integer between 0 and 255');
  }
  const updateBaseline = args.update_baseline === true;

  const name = safeName(optionalString(args, 'name'), parsedUrl.href);
  const currentPath = resolveWorkspacePath(config, join('.visualqa', `${name}.current.png`));
  const baselineArg = optionalString(args, 'baseline');
  const baselinePath = resolveWorkspacePath(config, baselineArg ?? join('.visualqa', `${name}.baseline.png`));
  const diffPath = resolveWorkspacePath(config, join('.visualqa', `${name}.diff.png`));

  const { heuristics, consoleErrors } = await captureUrl(parsedUrl.href, currentPath, width, height, fullPage);
  await enforceSizeLimit(config, currentPath);

  const lines = [`Verified ${parsedUrl.href} at ${width}x${height}${fullPage ? ' (full page)' : ''}`];
  const findings = formatHeuristics(heuristics, consoleErrors);
  lines.push(...(findings.length > 0 ? findings : ['Heuristics: no overflow, broken images, or console errors detected']));

  const hasBaseline = await fileExists(baselinePath);
  if (!hasBaseline || updateBaseline) {
    await mkdir(dirname(baselinePath), { recursive: true });
    await copyFile(currentPath, baselinePath);
    lines.push(`${hasBaseline ? 'Baseline updated' : 'Baseline created'}: ${relative(config.root, baselinePath)}`);
    return { text: lines.join('\n'), imagePath: currentPath };
  }

  const diff = await comparePngImages(baselinePath, currentPath, diffPath, Math.trunc(threshold));
  if (!diff.comparable) {
    lines.push('Result: FAIL, images could not be compared (different dimensions or unsupported PNG format)');
    return { text: lines.join('\n'), imagePath: currentPath };
  }

  const verdict = evaluateDiff(diff.diffRatio, maxDiffRatio);
  lines.push(`Diff: ${verdict.message} (${diff.changedPixels} of ${diff.totalPixels} pixels differ)`);
  lines.push(`Diff image: ${relative(config.root, diffPath)}`);
  lines.push(`Result: ${verdict.pass ? 'PASS' : 'FAIL'}`);
  return { text: lines.join('\n'), imagePath: diffPath };
}

async function diffImages(config: WorkspaceConfig, args: Record<string, unknown>): Promise<ToolResult> {
  const baselinePath = resolveWorkspacePath(config, requireString(args, 'baseline'));
  const currentPath = resolveWorkspacePath(config, requireString(args, 'current'));
  const outPath = resolveWorkspacePath(config, optionalString(args, 'out') ?? join('.visualqa', 'diff.png'));
  const threshold = optionalNumber(args, 'threshold') ?? 10;
  if (!Number.isInteger(threshold) || threshold < 0 || threshold > 255) {
    throw new Error('threshold must be an integer between 0 and 255');
  }
  const maxDiffRatio = optionalNumber(args, 'max_diff_ratio') ?? 0.01;
  if (maxDiffRatio < 0 || maxDiffRatio > 1) throw new Error('max_diff_ratio must be between 0 and 1');

  for (const [label, file] of [
    ['baseline', baselinePath],
    ['current', currentPath],
  ] as const) {
    if (!(await fileExists(file))) throw new Error(`The ${label} image does not exist: ${relative(config.root, file)}`);
  }

  await mkdir(dirname(outPath), { recursive: true });
  const diff = await comparePngImages(baselinePath, currentPath, outPath, Math.trunc(threshold));
  if (!diff.comparable) {
    return { text: 'Result: FAIL, images could not be compared (different dimensions or unsupported PNG format)' };
  }
  const verdict = evaluateDiff(diff.diffRatio, maxDiffRatio);
  return {
    text: [
      `Diff: ${verdict.message} (${diff.changedPixels} of ${diff.totalPixels} pixels differ)`,
      `Diff image: ${relative(config.root, outPath)}`,
      `Result: ${verdict.pass ? 'PASS' : 'FAIL'}`,
    ].join('\n'),
    imagePath: outPath,
  };
}

const VIEWPORT_SCHEMA = {
  viewport_width: { type: 'integer', minimum: 200, maximum: 2000, description: 'Viewport width in CSS pixels (default 1280)' },
  viewport_height: { type: 'integer', minimum: 200, maximum: 4000, description: 'Viewport height in CSS pixels (default 800)' },
  full_page: { type: 'boolean', description: 'Capture the full scrollable page (default true)' },
} as const;

export function createTools(config: WorkspaceConfig): ToolDefinition[] {
  return [
    {
      name: 'capture_page',
      description:
        'Capture a screenshot of an http(s) URL into .visualqa/ inside the workspace and report page heuristics (horizontal overflow, broken images, console errors).',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Page URL to capture' },
          name: { type: 'string', description: 'File name stem under .visualqa/ (default derived from the URL)' },
          ...VIEWPORT_SCHEMA,
        },
        required: ['url'],
        additionalProperties: false,
      },
      handler: (args) => capturePage(config, args),
    },
    {
      name: 'verify_page',
      description:
        'Capture a page and compare it with its baseline screenshot using pngtool pixel diffing plus quick visual heuristics. Creates or updates the baseline when missing or when update_baseline is true. Returns PASS or FAIL.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Page URL to verify' },
          name: { type: 'string', description: 'File name stem under .visualqa/ (default derived from the URL)' },
          baseline: { type: 'string', description: 'Baseline image path inside the workspace (default .visualqa/<name>.baseline.png)' },
          max_diff_ratio: { type: 'number', minimum: 0, maximum: 1, description: 'Largest allowed changed-pixel ratio (default 0.01)' },
          threshold: { type: 'integer', minimum: 0, maximum: 255, description: 'Per-channel difference threshold (default 10)' },
          update_baseline: { type: 'boolean', description: 'Overwrite the baseline with the current screenshot' },
          ...VIEWPORT_SCHEMA,
        },
        required: ['url'],
        additionalProperties: false,
      },
      handler: (args) => verifyPage(config, args),
    },
    {
      name: 'diff_images',
      description: 'Diff two PNG screenshots inside the workspace with pngtool and write a highlighted diff image.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          baseline: { type: 'string', description: 'Baseline PNG path inside the workspace' },
          current: { type: 'string', description: 'Current PNG path inside the workspace' },
          out: { type: 'string', description: 'Diff image output path inside the workspace (default .visualqa/diff.png)' },
          threshold: { type: 'integer', minimum: 0, maximum: 255, description: 'Per-channel difference threshold (default 10)' },
          max_diff_ratio: { type: 'number', minimum: 0, maximum: 1, description: 'Largest allowed changed-pixel ratio (default 0.01)' },
        },
        required: ['baseline', 'current'],
        additionalProperties: false,
      },
      handler: (args) => diffImages(config, args),
    },
  ];
}
