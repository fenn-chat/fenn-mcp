import type { CommandDeps } from "../../src/cli/types.js";
import { MemoryCredentialProvider } from "../../src/credentials/provider.js";
import { FAKE_TOKEN, FAKE_TOKEN_2, routeFetch, SAMPLE_ME } from "../helpers.js";
import { FakeClaudeCli } from "./claude-cli.js";
import { type ScriptedAnswer, ScriptedPrompter } from "./prompter.js";
import { FakeMcpVerifier } from "./verifier.js";

export interface FakeDeps extends CommandDeps {
  credentials: MemoryCredentialProvider;
  claude: FakeClaudeCli;
  verifier: FakeMcpVerifier;
  prompter: ScriptedPrompter;
  sharedLog: string[];
}

export function makeDeps(
  overrides: {
    answers?: ScriptedAnswer[];
    storedToken?: string | null;
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    isTTY?: boolean;
  } = {},
): FakeDeps {
  const sharedLog: string[] = [];
  const secrets = [FAKE_TOKEN, FAKE_TOKEN_2];
  const credentials = new MemoryCredentialProvider(overrides.storedToken ?? null);
  const claude = new FakeClaudeCli(secrets, sharedLog);
  const verifier = new FakeMcpVerifier(sharedLog);
  const prompter = new ScriptedPrompter(overrides.answers ?? []);
  const fetchImpl = overrides.fetch ?? routeFetch({ "/api/v1/me": { status: 200, body: SAMPLE_ME } }).fetchImpl;
  return {
    credentials,
    claude,
    verifier,
    prompter,
    fetch: fetchImpl,
    env: overrides.env ?? {},
    stdout: process.stdout,
    isTTY: overrides.isTTY ?? true,
    packageVersion: "0.1.0",
    platform: "darwin",
    nodePath: "/fake/node",
    cliPath: "/fake/dist/cli.js",
    sharedLog,
  };
}
