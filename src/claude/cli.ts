import { type RegisteredServer, readUserScopeEntry, resolveClaudeConfigPath, type UserScopeEntry } from "./config.js";
import type { ProcessRunner } from "./process-runner.js";
import { addArgv, CLAUDE_SCOPE, type StdioServerSpec } from "./registration.js";

export const MINIMUM_CLAUDE_VERSION = "2.0.0";
export const TESTED_CLAUDE_VERSION = "2.1.251";

export interface ClaudeInstall {
  path: string;
  version: string;
  compatible: boolean;
}

export type ClaudeScope = "user" | "local" | "project" | "unknown";
export type ClaudeStatus = "connected" | "failed" | "needs_auth" | "pending_approval" | "unknown";

export interface ClaudeServerStatus {
  exists: boolean;
  scope: ClaudeScope | null;
  status: ClaudeStatus | null;
  type: string | null;
  command: string | null;
  argsText: string | null;
  /** Names only, parsed from "Configured servers: a, b". */
  otherServers: string[];
}

export interface ClaudeCli {
  configPath(): string;
  locate(): Promise<ClaudeInstall | null>;
  getServer(name: string): Promise<ClaudeServerStatus>;
  readUserScopeEntry(name: string): Promise<UserScopeEntry>;
  addServer(spec: StdioServerSpec): Promise<void>;
  /** Restore path only: re-registers an exact previous entry through `claude mcp add-json`. */
  addServerJson(name: string, entry: RegisteredServer): Promise<void>;
  removeServer(name: string): Promise<void>;
}

export function parseClaudeVersion(output: string): string | null {
  const match = /(\d+\.\d+\.\d+)/.exec(output);
  return match?.[1] ?? null;
}

export function compareSemver(a: string, b: string): number {
  const left = a.split(".").map((part) => Number.parseInt(part, 10));
  const right = b.split(".").map((part) => Number.parseInt(part, 10));
  for (let index = 0; index < 3; index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function parseScope(value: string): ClaudeScope {
  const lower = value.toLowerCase();
  if (lower.startsWith("user")) return "user";
  if (lower.startsWith("local")) return "local";
  if (lower.startsWith("project")) return "project";
  return "unknown";
}

function parseStatus(value: string): ClaudeStatus {
  const lower = value.toLowerCase();
  if (lower.includes("connected")) return "connected";
  if (lower.includes("needs authentication")) return "needs_auth";
  if (lower.includes("pending")) return "pending_approval";
  if (lower.includes("failed") || lower.includes("error")) return "failed";
  return "unknown";
}

/** Tolerant parser for the human-readable output of `claude mcp get <name>`. */
export function parseMcpGetOutput(stdout: string, stderr: string, code: number | null): ClaudeServerStatus {
  const text = `${stdout}\n${stderr}`;
  const missing = /No MCP server named\s+"?([^"\n]+)"?/i.exec(text);
  if (missing) {
    const listMatch = /Configured servers:\s*(.*)/i.exec(text);
    const otherServers = listMatch?.[1]
      ? listMatch[1]
          .split(",")
          .map((name) => name.trim())
          .filter((name) => name.length > 0 && name !== "(none)")
      : [];
    return { exists: false, scope: null, status: null, type: null, command: null, argsText: null, otherServers };
  }
  const fields: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(Scope|Status|Type|Command|Args|URL)\s*:\s*(.*)$/i.exec(line);
    if (match?.[1] && match[2] !== undefined) fields[match[1].toLowerCase()] = match[2].trim();
  }
  const exists =
    code === 0 && (fields.scope !== undefined || fields.type !== undefined || fields.command !== undefined);
  if (!exists) {
    return { exists: false, scope: null, status: null, type: null, command: null, argsText: null, otherServers: [] };
  }
  return {
    exists: true,
    scope: fields.scope === undefined ? "unknown" : parseScope(fields.scope),
    status: fields.status === undefined ? "unknown" : parseStatus(fields.status),
    type: fields.type ?? null,
    command: fields.command ?? null,
    argsText: fields.args ?? null,
    otherServers: [],
  };
}

function summarizeFailure(
  what: string,
  result: { code: number | null; stdout: string; stderr: string; timedOut: boolean; spawnError: string | null },
): string {
  if (result.spawnError) return `${what}: could not start claude (${result.spawnError})`;
  if (result.timedOut) return `${what}: claude timed out`;
  const detail = `${result.stderr}\n${result.stdout}`.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(" | ");
  return `${what}: claude exited with code ${result.code ?? "unknown"}${detail ? ` (${detail})` : ""}`;
}

/** Runs the documented `claude mcp` commands without a shell and never passes the token anywhere. */
export class ClaudeCliAdapter implements ClaudeCli {
  private readonly executable: string;

  constructor(
    private readonly runner: ProcessRunner,
    private readonly env: NodeJS.ProcessEnv,
    options: { executable?: string } = {},
  ) {
    this.executable = options.executable ?? "claude";
  }

  configPath(): string {
    return resolveClaudeConfigPath(this.env);
  }

  async locate(): Promise<ClaudeInstall | null> {
    const result = await this.runner.run(this.executable, ["--version"], { timeoutMs: 20_000 });
    if (result.spawnError || result.code !== 0) return null;
    const version = parseClaudeVersion(result.stdout) ?? parseClaudeVersion(result.stderr);
    if (!version) return null;
    return { path: this.executable, version, compatible: compareSemver(version, MINIMUM_CLAUDE_VERSION) >= 0 };
  }

  async getServer(name: string): Promise<ClaudeServerStatus> {
    const result = await this.runner.run(this.executable, ["mcp", "get", name], { timeoutMs: 45_000 });
    if (result.spawnError) throw new Error(summarizeFailure("inspecting the MCP registration", result));
    return parseMcpGetOutput(result.stdout, result.stderr, result.code);
  }

  readUserScopeEntry(name: string): Promise<UserScopeEntry> {
    return readUserScopeEntry(name, this.env);
  }

  async addServer(spec: StdioServerSpec): Promise<void> {
    const result = await this.runner.run(this.executable, addArgv(spec), { timeoutMs: 30_000 });
    if (result.code !== 0) throw new Error(summarizeFailure("registering the MCP server", result));
  }

  async addServerJson(name: string, entry: RegisteredServer): Promise<void> {
    const result = await this.runner.run(
      this.executable,
      ["mcp", "add-json", name, JSON.stringify(entry), "--scope", CLAUDE_SCOPE],
      { timeoutMs: 30_000 },
    );
    if (result.code !== 0) throw new Error(summarizeFailure("restoring the previous MCP registration", result));
  }

  async removeServer(name: string): Promise<void> {
    const result = await this.runner.run(this.executable, ["mcp", "remove", name, "-s", CLAUDE_SCOPE], {
      timeoutMs: 30_000,
    });
    if (result.code !== 0) throw new Error(summarizeFailure("removing the MCP registration", result));
  }
}
