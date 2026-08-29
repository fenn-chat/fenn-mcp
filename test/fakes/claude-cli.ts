import { strict as assert } from "node:assert";
import type { ClaudeCli, ClaudeInstall, ClaudeServerStatus } from "../../src/claude/cli.js";
import type { RegisteredServer, UserScopeEntry } from "../../src/claude/config.js";
import { addArgv, type StdioServerSpec, specToEntry } from "../../src/claude/registration.js";

export interface RecordedOp {
  op: "add" | "add-json" | "remove";
  argv: string[];
}

/** In-memory stand-in for the `claude` CLI: user-scope registry, operation log, failure injection. */
export class FakeClaudeCli implements ClaudeCli {
  readonly ops: RecordedOp[] = [];
  readonly sharedLog: string[];
  install: ClaudeInstall | null = { path: "claude", version: "2.1.251", compatible: true };
  failOn: Set<"add" | "add-json" | "remove"> = new Set();
  /** Scripted answers for `getServer`; when empty the registry decides. */
  statusScript: ClaudeServerStatus[] = [];
  connectionStatus: ClaudeServerStatus["status"] = "connected";
  readable = true;
  private readonly registry = new Map<string, RegisteredServer>();

  constructor(
    private readonly secrets: string[] = [],
    sharedLog: string[] = [],
  ) {
    this.sharedLog = sharedLog;
  }

  seed(name: string, entry: RegisteredServer): void {
    this.registry.set(name, structuredClone(entry));
  }

  registered(name: string): RegisteredServer | null {
    const entry = this.registry.get(name);
    return entry ? structuredClone(entry) : null;
  }

  configPath(): string {
    return "/fake/.claude.json";
  }

  async locate(): Promise<ClaudeInstall | null> {
    return this.install;
  }

  async getServer(name: string): Promise<ClaudeServerStatus> {
    const scripted = this.statusScript.shift();
    if (scripted) return scripted;
    const entry = this.registry.get(name);
    if (!entry) {
      return {
        exists: false,
        scope: null,
        status: null,
        type: null,
        command: null,
        argsText: null,
        otherServers: [...this.registry.keys()],
      };
    }
    return {
      exists: true,
      scope: "user",
      status: this.connectionStatus,
      type: typeof entry.type === "string" ? entry.type : "stdio",
      command: typeof entry.command === "string" ? entry.command : null,
      argsText: Array.isArray(entry.args) ? entry.args.join(" ") : null,
      otherServers: [],
    };
  }

  async readUserScopeEntry(name: string): Promise<UserScopeEntry> {
    if (!this.readable) return { path: this.configPath(), readable: false, entry: null, error: "invalid JSON" };
    return { path: this.configPath(), readable: true, entry: this.registered(name), error: null };
  }

  private record(op: RecordedOp["op"], argv: string[]): void {
    const joined = argv.join(" ");
    for (const secret of this.secrets) assert.equal(joined.includes(secret), false, `secret in claude argv (${op})`);
    assert.equal(argv.includes("--env"), false, "setup must never pass --env to claude");
    assert.equal(argv.includes("-e"), false, "setup must never pass -e to claude");
    this.ops.push({ op, argv });
    this.sharedLog.push(`claude:${op}`);
  }

  async addServer(spec: StdioServerSpec): Promise<void> {
    this.record("add", addArgv(spec));
    if (this.failOn.has("add")) throw new Error("registering the MCP server: claude exited with code 1 (simulated)");
    if (this.registry.has(spec.name)) throw new Error(`MCP server ${spec.name} already exists in user config`);
    this.registry.set(spec.name, specToEntry(spec));
  }

  async addServerJson(name: string, entry: RegisteredServer): Promise<void> {
    this.record("add-json", ["mcp", "add-json", name, JSON.stringify(entry), "--scope", "user"]);
    if (this.failOn.has("add-json"))
      throw new Error("restoring the previous MCP registration: claude exited with code 1 (simulated)");
    this.registry.set(name, structuredClone(entry));
  }

  async removeServer(name: string): Promise<void> {
    this.record("remove", ["mcp", "remove", name, "-s", "user"]);
    if (this.failOn.has("remove"))
      throw new Error("removing the MCP registration: claude exited with code 1 (simulated)");
    this.registry.delete(name);
  }
}
