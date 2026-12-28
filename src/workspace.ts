import { resolve, sep } from 'node:path';

export interface WorkspaceConfig {
  /** Absolute workspace root; every file path the server touches must stay inside it. */
  root: string;
  /** Maximum screenshot file size in bytes. */
  maxBytes: number;
  maxViewportWidth: number;
  maxViewportHeight: number;
  /** Optional host allowlist for URLs the server may open. */
  allowedHosts?: string[];
}

function positiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

export function createWorkspaceConfig(overrides: Partial<WorkspaceConfig> = {}): WorkspaceConfig {
  const env = process.env;
  const root = resolve(overrides.root ?? env.VISUALQA_WORKSPACE ?? process.cwd());
  const maxBytes = overrides.maxBytes ?? positiveInt(env.VISUALQA_MAX_BYTES, 10 * 1024 * 1024);
  const maxViewportWidth = overrides.maxViewportWidth ?? positiveInt(env.VISUALQA_MAX_VIEWPORT_WIDTH, 2000);
  const maxViewportHeight = overrides.maxViewportHeight ?? positiveInt(env.VISUALQA_MAX_VIEWPORT_HEIGHT, 4000);

  const hostsFromEnv = env.VISUALQA_ALLOWED_HOSTS;
  const hosts =
    overrides.allowedHosts ??
    (hostsFromEnv
      ? hostsFromEnv
          .split(',')
          .map((host) => host.trim().toLowerCase())
          .filter((host) => host !== '')
      : undefined);

  const config: WorkspaceConfig = { root, maxBytes, maxViewportWidth, maxViewportHeight };
  if (hosts && hosts.length > 0) config.allowedHosts = hosts;
  return config;
}

/** Resolve a user-supplied path inside the workspace; throw when it escapes. */
export function resolveWorkspacePath(config: WorkspaceConfig, input: string): string {
  if (input.trim() === '') throw new Error('Path must not be empty');
  const candidate = resolve(config.root, input);
  const prefix = config.root.endsWith(sep) ? config.root : `${config.root}${sep}`;
  if (candidate !== config.root && !candidate.startsWith(prefix)) {
    throw new Error(`Path "${input}" is outside the workspace ${config.root}`);
  }
  return candidate;
}

export function validateUrl(url: string, config: WorkspaceConfig): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Not a valid URL: ${url}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Only http and https URLs are supported (got ${parsed.protocol})`);
  }
  if (config.allowedHosts && !config.allowedHosts.includes(parsed.hostname.toLowerCase())) {
    throw new Error(`Host ${parsed.hostname} is not allowed; set VISUALQA_ALLOWED_HOSTS to include it`);
  }
  return parsed;
}

function slugFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === '/' ? '-home' : parsed.pathname;
    return `${parsed.hostname}${path}`;
  } catch {
    return 'page';
  }
}

/** Build a safe file name stem from a requested name or the URL. */
export function safeName(input: string | undefined, url: string): string {
  const raw = input && input.trim() !== '' ? input : slugFromUrl(url);
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80);
  return cleaned === '' ? 'page' : cleaned;
}

export function viewportValue(
  value: unknown,
  fallback: number,
  max: number,
  label: string,
): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 200 || value > max) {
    throw new Error(`${label} must be an integer between 200 and ${max}`);
  }
  return value;
}
