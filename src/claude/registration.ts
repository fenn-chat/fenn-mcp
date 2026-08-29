import { PACKAGE_NAME } from "../version.js";
import type { RegisteredServer } from "./config.js";

export const FENN_SERVER_NAME = "fenn";
export const CLAUDE_SCOPE = "user";

export interface StdioServerSpec {
  name: typeof FENN_SERVER_NAME;
  type: "stdio";
  command: string;
  args: readonly string[];
  env: Record<string, string>;
  source: "pinned" | "local";
}

const EXACT_SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** The registration Claude Code will run: `npx -y @fenn-chat/mcp-server@<exact version> serve`. */
export function pinnedServerSpec(version: string): StdioServerSpec {
  if (!EXACT_SEMVER.test(version)) throw new Error(`Refusing to register a non-exact version: ${version}`);
  return {
    name: FENN_SERVER_NAME,
    type: "stdio",
    command: "npx",
    args: ["-y", `${PACKAGE_NAME}@${version}`, "serve"],
    env: {},
    source: "pinned",
  };
}

/** Developer-only registration of a local checkout (`fenn-mcp setup --local`). */
export function localServerSpec(nodePath: string, cliPath: string): StdioServerSpec {
  return {
    name: FENN_SERVER_NAME,
    type: "stdio",
    command: nodePath,
    args: [cliPath, "serve"],
    env: {},
    source: "local",
  };
}

export function addArgv(spec: StdioServerSpec): string[] {
  return ["mcp", "add", "--scope", CLAUDE_SCOPE, "--transport", "stdio", spec.name, "--", spec.command, ...spec.args];
}

function shellQuote(value: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
}

/** Display form of the registration command; never contains secrets. */
export function renderAddCommand(spec: StdioServerSpec): string {
  return `claude ${addArgv(spec).map(shellQuote).join(" ")}`;
}

export function specToEntry(spec: StdioServerSpec): RegisteredServer {
  return { type: "stdio", command: spec.command, args: [...spec.args], env: {} };
}

export function entryMatchesSpec(entry: RegisteredServer | null, spec: StdioServerSpec): boolean {
  if (!entry) return false;
  if (entry.type !== undefined && entry.type !== "stdio") return false;
  if (entry.command !== spec.command) return false;
  if (!Array.isArray(entry.args) || entry.args.length !== spec.args.length) return false;
  if (entry.args.some((arg, index) => arg !== spec.args[index])) return false;
  const envKeys = entry.env && typeof entry.env === "object" ? Object.keys(entry.env) : [];
  return envKeys.length === 0;
}

/** The package version an existing registration pins, `"latest"` when unpinned, `null` when it is not this package. */
export function pinnedVersionOf(entry: RegisteredServer | null): string | null {
  if (!entry || !Array.isArray(entry.args)) return null;
  for (const arg of entry.args) {
    if (typeof arg !== "string") continue;
    if (arg === PACKAGE_NAME) return "latest";
    if (arg.startsWith(`${PACKAGE_NAME}@`)) {
      const version = arg.slice(PACKAGE_NAME.length + 1);
      return version === "" ? "latest" : version;
    }
  }
  return null;
}

/** Human description of an existing entry: command and args verbatim, env values masked. */
export function describeEntry(entry: RegisteredServer): string {
  if (typeof entry.url === "string") {
    const type = typeof entry.type === "string" ? entry.type : "http";
    return `${type} ${entry.url}`;
  }
  const parts = [typeof entry.command === "string" ? entry.command : "(no command)"];
  if (Array.isArray(entry.args)) parts.push(...entry.args.map(String));
  const envKeys = entry.env && typeof entry.env === "object" ? Object.keys(entry.env) : [];
  const env = envKeys.length ? ` (env: ${envKeys.map((key) => `${key}=***`).join(", ")})` : "";
  return `${parts.join(" ")}${env}`;
}

/** Copy of an entry with environment values masked, safe to print in recovery instructions. */
export function maskEntry(entry: RegisteredServer): RegisteredServer {
  const masked: RegisteredServer = structuredClone(entry);
  if (masked.env && typeof masked.env === "object") {
    masked.env = Object.fromEntries(Object.keys(masked.env).map((key) => [key, "***"]));
  }
  if (masked.headers && typeof masked.headers === "object") {
    masked.headers = Object.fromEntries(Object.keys(masked.headers).map((key) => [key, "***"]));
  }
  return masked;
}
