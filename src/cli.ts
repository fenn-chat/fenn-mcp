#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import { Command, Option } from "commander";
import { FENN_TOOL_NAMES } from "./api/schemas.js";
import { ClaudeCliAdapter } from "./claude/cli.js";
import { NodeProcessRunner } from "./claude/process-runner.js";
import { collectDoctorReport, formatDoctorText } from "./cli/doctor.js";
import { ClackPrompter } from "./cli/prompts.js";
import { runRotate } from "./cli/rotate.js";
import { runSetup } from "./cli/setup.js";
import type { CommandDeps } from "./cli/types.js";
import { runUninstall } from "./cli/uninstall.js";
import { KeyringCredentialProvider } from "./credentials/keyring.js";
import { type CredentialProvider, DisabledCredentialProvider } from "./credentials/provider.js";
import { runServe } from "./serve.js";
import { StdioMcpVerifier } from "./verify/mcp.js";
import { PACKAGE_NAME, PACKAGE_VERSION } from "./version.js";

function keyringProvider(env: NodeJS.ProcessEnv): CredentialProvider {
  return env.FENN_MCP_KEYRING === "disabled" ? new DisabledCredentialProvider() : new KeyringCredentialProvider();
}

function criticalSectionGuard(): (active: boolean) => void {
  let active = false;
  let interrupts = 0;
  process.on("SIGINT", () => {
    if (!active) process.exit(130);
    interrupts += 1;
    if (interrupts >= 2) process.exit(130);
    process.stderr.write(
      "\nFinishing the current step safely; press Ctrl-C again to abort (may leave partial changes).\n",
    );
  });
  return (next: boolean) => {
    active = next;
    interrupts = 0;
  };
}

function buildDeps(): CommandDeps {
  const env = process.env;
  const runner = new NodeProcessRunner(env);
  return {
    credentials: keyringProvider(env),
    claude: new ClaudeCliAdapter(runner, env),
    verifier: new StdioMcpVerifier({ expectedTools: FENN_TOOL_NAMES }),
    prompter: new ClackPrompter(),
    fetch: globalThis.fetch,
    env,
    stdout: process.stdout,
    isTTY: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    packageVersion: PACKAGE_VERSION,
    platform: process.platform,
    nodePath: process.execPath,
    cliPath: fileURLToPath(import.meta.url),
    criticalSection: criticalSectionGuard(),
  };
}

const program = new Command();
program
  .name("fenn-mcp")
  .description(`${PACKAGE_NAME}: read-only Fenn MCP server and Claude Code setup`)
  .version(PACKAGE_VERSION, "-v, --version");

program
  .command("setup")
  .description("Store a Fenn token in the OS credential store and register the server with Claude Code")
  .option("--yes", "Skip the final confirmation (replacing an existing `fenn` server still asks)")
  .addOption(new Option("--local", "Register this checkout instead of the pinned npm package").hideHelp())
  .action(async (options: { yes?: boolean; local?: boolean }) => {
    const outcome = await runSetup(buildDeps(), { mode: "setup", ...options });
    process.exitCode = outcome.status === "failed" ? outcome.exitCode : 0;
  });

program
  .command("rotate")
  .description("Replace the stored Fenn token with a new one (validated before the old one is overwritten)")
  .option("--yes", "Skip the final confirmation")
  .addOption(new Option("--local", "Register this checkout instead of the pinned npm package").hideHelp())
  .action(async (options: { yes?: boolean; local?: boolean }) => {
    const outcome = await runRotate(buildDeps(), options);
    process.exitCode = outcome.status === "failed" ? outcome.exitCode : 0;
  });

program
  .command("doctor")
  .description("Diagnose the installation without printing secrets or personal data")
  .option("--json", "Print a machine-readable report")
  .option("--skip-live", "Skip the network and server-spawn checks")
  .action(async (options: { json?: boolean; skipLive?: boolean }) => {
    const report = await collectDoctorReport(buildDeps(), options);
    process.stdout.write(options.json ? `${JSON.stringify(report, null, 2)}\n` : `${formatDoctorText(report)}\n`);
  });

program
  .command("uninstall")
  .description("Remove the Claude Code registration and the stored Fenn token (asks first)")
  .option("--yes", "Skip the confirmation")
  .option("--credential-only", "Only remove the stored token")
  .action(async (options: { yes?: boolean; credentialOnly?: boolean }) => {
    const outcome = await runUninstall(buildDeps(), options);
    process.exitCode = outcome.status === "failed" ? outcome.exitCode : 0;
  });

program
  .command("serve")
  .description("Run the MCP server on stdio (used by Claude Code and other MCP clients)")
  .action(() => {
    // stdout is reserved for MCP protocol messages; route any stray console output to stderr.
    console.log = (...args: unknown[]) => console.error(...args);
    console.info = (...args: unknown[]) => console.error(...args);
    console.debug = (...args: unknown[]) => console.error(...args);
    runServe({ env: process.env, stderr: process.stderr, keychain: keyringProvider(process.env) });
  });

program.parseAsync(process.argv).catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
