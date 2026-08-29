import { execFile } from "node:child_process";
import { TOKEN_ENV } from "../credentials/env.js";

export interface RunOptions {
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  cwd?: string;
}

export interface RunResult {
  code: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** Set when the executable could not be started at all (for example ENOENT). */
  spawnError: string | null;
}

export interface ProcessRunner {
  run(file: string, args: readonly string[], options?: RunOptions): Promise<RunResult>;
}

/** Child environment: the parent's, plus overrides, minus the Fenn token. */
export function childEnv(base: NodeJS.ProcessEnv, extra?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, ...(extra ?? {}) };
  delete env[TOKEN_ENV];
  return env;
}

const SPAWN_ERROR_CODES = new Set(["ENOENT", "EACCES", "EINVAL", "EPERM"]);

/** Runs executables without a shell, so arguments are never re-parsed. */
export class NodeProcessRunner implements ProcessRunner {
  constructor(private readonly baseEnv: NodeJS.ProcessEnv = process.env) {}

  run(file: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
    return new Promise((resolve) => {
      execFile(
        file,
        [...args],
        {
          env: childEnv(this.baseEnv, options.env),
          timeout: options.timeoutMs ?? 30_000,
          maxBuffer: 4 * 1024 * 1024,
          windowsHide: true,
          shell: false,
          encoding: "utf8",
          ...(options.cwd ? { cwd: options.cwd } : {}),
        },
        (error, stdout, stderr) => {
          if (!error) {
            resolve({ code: 0, signal: null, stdout, stderr, timedOut: false, spawnError: null });
            return;
          }
          const failure = error as NodeJS.ErrnoException & {
            killed?: boolean;
            signal?: string;
            code?: number | string;
          };
          const timedOut = failure.killed === true && failure.signal === "SIGTERM";
          const code = typeof failure.code === "number" ? failure.code : null;
          const spawnError =
            typeof failure.code === "string" && SPAWN_ERROR_CODES.has(failure.code) ? failure.code : null;
          resolve({
            code,
            signal: typeof failure.signal === "string" ? failure.signal : null,
            stdout: String(stdout ?? ""),
            stderr: String(stderr ?? ""),
            timedOut,
            spawnError,
          });
        },
      );
    });
  }
}
