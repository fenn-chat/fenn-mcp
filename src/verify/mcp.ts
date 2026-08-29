import type { RegisteredServer } from "../claude/config.js";
import type { StdioServerSpec } from "../claude/registration.js";

export interface VerifyTarget {
  command: string;
  args: readonly string[];
  source: "registered" | "pinned" | "local";
}

export interface VerifyResult {
  ok: boolean;
  toolNames: string[];
  missing: string[];
  unexpected: string[];
  error: string | null;
  durationMs: number;
}

export interface McpVerifier {
  verify(target: VerifyTarget, options?: { timeoutMs?: number }): Promise<VerifyResult>;
}

/** Prefer the exact registration Claude Code will launch; fall back to the spec that setup is about to register. */
export function resolveVerifyTarget(registered: RegisteredServer | null, spec: StdioServerSpec): VerifyTarget {
  if (registered && typeof registered.command === "string" && Array.isArray(registered.args)) {
    return { command: registered.command, args: registered.args.map(String), source: "registered" };
  }
  return { command: spec.command, args: [...spec.args], source: spec.source };
}

export interface StdioVerifierOptions {
  expectedTools: readonly string[];
  /** Extra environment for the spawned server; the verifier always disables the keyring and strips FENN_TOKEN. */
  env?: Record<string, string>;
}

/**
 * Spawns the server exactly as an MCP client would, completes the MCP handshake, and compares
 * `tools/list` with the expected seven names. The child never sees the Fenn token and never
 * touches the OS credential store, so verification is side-effect free.
 */
export class StdioMcpVerifier implements McpVerifier {
  constructor(private readonly options: StdioVerifierOptions) {}

  async verify(target: VerifyTarget, options: { timeoutMs?: number } = {}): Promise<VerifyResult> {
    const started = Date.now();
    const timeoutMs = options.timeoutMs ?? 90_000;
    const { Client } = await import("@modelcontextprotocol/client");
    const { StdioClientTransport, getDefaultEnvironment } = await import("@modelcontextprotocol/client/stdio");
    const env: Record<string, string> = { ...getDefaultEnvironment(), ...(this.options.env ?? {}) };
    delete env.FENN_TOKEN;
    env.FENN_MCP_KEYRING = "disabled";

    const client = new Client({ name: "fenn-mcp-verifier", version: "1.0.0" });
    const transport = new StdioClientTransport({
      command: target.command,
      args: [...target.args],
      env,
      stderr: "pipe",
    });
    const stderrChunks: string[] = [];
    transport.stderr?.on("data", (chunk: Buffer | string) => {
      stderrChunks.push(String(chunk));
      if (stderrChunks.length > 50) stderrChunks.shift();
    });

    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`the server did not answer tools/list within ${timeoutMs} ms`)),
        timeoutMs,
      );
    });
    try {
      const names = await Promise.race([
        (async () => {
          await client.connect(transport);
          const listed = await client.listTools();
          return listed.tools.map((tool) => tool.name);
        })(),
        timeout,
      ]);
      const expected = new Set(this.options.expectedTools);
      const actual = new Set(names);
      const missing = [...expected].filter((name) => !actual.has(name));
      const unexpected = [...actual].filter((name) => !expected.has(name));
      return {
        ok: missing.length === 0 && unexpected.length === 0 && names.length === expected.size,
        toolNames: names,
        missing,
        unexpected,
        error: null,
        durationMs: Date.now() - started,
      };
    } catch (error) {
      const stderr = stderrChunks.join("").trim().split(/\r?\n/).filter(Boolean).slice(-3).join(" | ");
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        toolNames: [],
        missing: [...this.options.expectedTools],
        unexpected: [],
        error: stderr ? `${message} (server stderr: ${stderr})` : message,
        durationMs: Date.now() - started,
      };
    } finally {
      if (timer) clearTimeout(timer);
      await client.close().catch(() => {});
    }
  }
}
