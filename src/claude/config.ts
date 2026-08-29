import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** A user-scope MCP server entry exactly as stored in Claude Code's `.claude.json`. */
export interface RegisteredServer {
  type?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  [key: string]: unknown;
}

export interface UserScopeEntry {
  path: string;
  /** `false` when the file exists but could not be read or parsed. */
  readable: boolean;
  entry: RegisteredServer | null;
  error: string | null;
}

/** Claude Code stores user-scope MCP servers in `.claude.json` under `CLAUDE_CONFIG_DIR` or the home directory. */
export function resolveClaudeConfigPath(env: NodeJS.ProcessEnv, home: () => string = homedir): string {
  const dir = env.CLAUDE_CONFIG_DIR?.trim();
  return join(dir ? dir : home(), ".claude.json");
}

/** Read-only: this package never writes Claude's config file; the `claude` CLI is the only writer. */
export async function readUserScopeEntry(name: string, env: NodeJS.ProcessEnv): Promise<UserScopeEntry> {
  const path = resolveClaudeConfigPath(env);
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { path, readable: true, entry: null, error: null };
    return { path, readable: false, entry: null, error: code ?? "unreadable" };
  }
  try {
    const parsed = JSON.parse(raw) as { mcpServers?: Record<string, unknown> };
    const servers = parsed.mcpServers;
    const entry = servers && typeof servers === "object" ? servers[name] : undefined;
    if (entry === undefined) return { path, readable: true, entry: null, error: null };
    if (typeof entry !== "object" || entry === null)
      return { path, readable: false, entry: null, error: "malformed entry" };
    return { path, readable: true, entry: structuredClone(entry as RegisteredServer), error: null };
  } catch {
    return { path, readable: false, entry: null, error: "invalid JSON" };
  }
}
