import type { ClaudeCli } from "../claude/cli.js";
import type { CredentialProvider } from "../credentials/provider.js";
import type { McpVerifier } from "../verify/mcp.js";

export const CANCELLED: unique symbol = Symbol("cancelled");
export type Cancelled = typeof CANCELLED;

export interface Spinner {
  start(message: string): void;
  stop(message: string): void;
}

export interface Prompter {
  intro(title: string): void;
  note(body: string, title?: string): void;
  password(message: string, validate: (value: string) => string | undefined): Promise<string | Cancelled>;
  confirm(message: string, initialValue: boolean): Promise<boolean | Cancelled>;
  spinner(): Spinner;
  outro(message: string): void;
  cancel(message: string): void;
  info(message: string): void;
  step(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface CommandDeps {
  credentials: CredentialProvider;
  claude: ClaudeCli;
  verifier: McpVerifier;
  prompter: Prompter;
  fetch: typeof fetch;
  env: NodeJS.ProcessEnv;
  stdout: NodeJS.WritableStream;
  isTTY: boolean;
  packageVersion: string;
  platform: NodeJS.Platform;
  /** Node executable and compiled CLI path of this installation (used by `--local` and doctor). */
  nodePath: string;
  cliPath: string;
  /** Defers SIGINT while a multi-step change is in flight. */
  criticalSection?: (active: boolean) => void;
}
