import { FENN_TOOL_NAMES } from "../../src/api/schemas.js";
import type { McpVerifier, VerifyResult, VerifyTarget } from "../../src/verify/mcp.js";

export class FakeMcpVerifier implements McpVerifier {
  readonly targets: VerifyTarget[] = [];
  toolNames: string[] = [...FENN_TOOL_NAMES];
  error: string | null = null;

  constructor(private readonly sharedLog: string[] = []) {}

  async verify(target: VerifyTarget): Promise<VerifyResult> {
    this.targets.push(target);
    this.sharedLog.push("verify");
    if (this.error)
      return {
        ok: false,
        toolNames: [],
        missing: [...FENN_TOOL_NAMES],
        unexpected: [],
        error: this.error,
        durationMs: 1,
      };
    const expected = new Set<string>(FENN_TOOL_NAMES);
    const actual = new Set(this.toolNames);
    const missing = [...expected].filter((name) => !actual.has(name));
    const unexpected = [...actual].filter((name) => !expected.has(name));
    return {
      ok: missing.length === 0 && unexpected.length === 0,
      toolNames: [...this.toolNames],
      missing,
      unexpected,
      error: null,
      durationMs: 1,
    };
  }
}
