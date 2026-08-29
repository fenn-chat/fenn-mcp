import { strict as assert } from "node:assert";
import type { ProcessRunner, RunOptions, RunResult } from "../../src/claude/process-runner.js";

export interface RecordedSpawn {
  file: string;
  args: string[];
  env: NodeJS.ProcessEnv;
}

/** Records every spawn and asserts that no secret reaches argv or the child environment. */
export class RecordingProcessRunner implements ProcessRunner {
  readonly spawns: RecordedSpawn[] = [];
  readonly responses = new Map<string, Partial<RunResult>>();

  constructor(private readonly secrets: string[] = []) {}

  respond(argvPrefix: string, result: Partial<RunResult>): void {
    this.responses.set(argvPrefix, result);
  }

  async run(file: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
    const env = options.env ?? {};
    const joined = [file, ...args].join(" ");
    for (const secret of this.secrets) {
      assert.equal(joined.includes(secret), false, "secret leaked into child argv");
      for (const value of Object.values(env))
        assert.equal(String(value).includes(secret), false, "secret leaked into child env");
    }
    assert.equal("FENN_TOKEN" in env, false, "FENN_TOKEN must not be passed to child processes");
    this.spawns.push({ file, args: [...args], env });
    const key = [...this.responses.keys()].find((prefix) => args.join(" ").startsWith(prefix));
    const scripted = key ? this.responses.get(key) : undefined;
    return { code: 0, signal: null, stdout: "", stderr: "", timedOut: false, spawnError: null, ...scripted };
  }
}
