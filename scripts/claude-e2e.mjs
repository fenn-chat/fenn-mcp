// Opt-in end-to-end check against the real `claude` CLI, fully isolated from the user's configuration:
// CLAUDE_CONFIG_DIR points at a temporary directory (Claude Code stores user-scope MCP servers in
// <CLAUDE_CONFIG_DIR>/.claude.json), and the real ~/.claude.json is hashed before and after as a guard.
// Run with: FENN_MCP_E2E=1 node scripts/claude-e2e.mjs
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { FENN_TOOL_NAMES } from "../dist/api/schemas.js";
import { ClaudeCliAdapter } from "../dist/claude/cli.js";
import { readUserScopeEntry } from "../dist/claude/config.js";
import { NodeProcessRunner } from "../dist/claude/process-runner.js";
import { localServerSpec } from "../dist/claude/registration.js";
import { resolveVerifyTarget, StdioMcpVerifier } from "../dist/verify/mcp.js";

if (process.env.FENN_MCP_E2E !== "1") {
  process.stdout.write("Skipping the Claude Code end-to-end check (set FENN_MCP_E2E=1 to run it).\n");
  process.exit(0);
}

const realConfig = join(homedir(), ".claude.json");
const digest = () =>
  existsSync(realConfig) ? createHash("sha256").update(readFileSync(realConfig)).digest("hex") : "absent";
const before = digest();

const configDir = mkdtempSync(join(tmpdir(), "fenn-mcp-claude-e2e-"));
const env = { ...process.env, CLAUDE_CONFIG_DIR: configDir, FENN_MCP_KEYRING: "disabled" };
delete env.FENN_TOKEN;
const claude = new ClaudeCliAdapter(new NodeProcessRunner(env), env);
const failures = [];
try {
  const install = await claude.locate();
  if (!install) throw new Error("claude is not installed; nothing to verify");
  process.stdout.write(`claude ${install.version} (compatible: ${install.compatible}) — config dir ${configDir}\n`);

  const spec = localServerSpec(process.execPath, resolve("dist/cli.js"));
  const initial = await claude.getServer("fenn");
  if (initial.exists) failures.push("the isolated config already had a fenn server");
  await claude.addServer(spec);
  const entry = await readUserScopeEntry("fenn", env);
  if (!entry.entry || entry.entry.command !== spec.command) failures.push(`registration not found in ${entry.path}`);
  const status = await claude.getServer("fenn");
  if (!status.exists || status.scope !== "user") failures.push(`unexpected status ${JSON.stringify(status)}`);
  if (status.status !== "connected") failures.push(`claude did not connect to the registered server: ${status.status}`);
  const verifier = new StdioMcpVerifier({ expectedTools: FENN_TOOL_NAMES });
  const verified = await verifier.verify(resolveVerifyTarget(entry.entry, spec));
  if (!verified.ok) failures.push(`verification failed: ${verified.error ?? verified.toolNames.join(",")}`);
  await claude.removeServer("fenn");
  const after = await claude.getServer("fenn");
  if (after.exists) failures.push("fenn was not removed");
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
} finally {
  rmSync(configDir, { recursive: true, force: true });
}
if (digest() !== before) failures.push("the real ~/.claude.json changed during the isolated run");
if (failures.length) {
  process.stderr.write(`${failures.map((failure) => `- ${failure}`).join("\n")}\n`);
  process.exit(1);
}
process.stdout.write("Claude Code end-to-end registration check passed in an isolated config directory.\n");
