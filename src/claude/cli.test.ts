import { strict as assert } from "node:assert";
import { test } from "node:test";
import { RecordingProcessRunner } from "../../test/fakes/process-runner.js";
import { FAKE_TOKEN } from "../../test/helpers.js";
import { ClaudeCliAdapter, compareSemver, parseClaudeVersion, parseMcpGetOutput } from "./cli.js";
import { pinnedServerSpec } from "./registration.js";

const CONNECTED = `fenn:
  Scope: User config (available in all your projects)
  Status: ✔ Connected
  Type: stdio
  Command: npx
  Args: -y @fenn-chat/mcp-server@0.1.0 serve
  Environment:

To remove this server, run: claude mcp remove "fenn" -s user
`;
const FAILED = `fenn:
  Scope: Local config (private to you in this project)
  Status: ✘ Failed to connect
  Type: stdio
  Command: node
  Args: /somewhere/server.js
`;
const HTTP = `fenn:
  Scope: Project config (shared via .mcp.json)
  Status: ! Needs authentication
  Type: http
  URL: https://example.invalid/mcp
`;
const MISSING = `No MCP server named "fenn". Configured servers: figma, xcode
`;

test("parseMcpGetOutput understands connected, failed, http, missing, and garbage output", () => {
  const connected = parseMcpGetOutput(CONNECTED, "", 0);
  assert.deepEqual(connected, {
    exists: true,
    scope: "user",
    status: "connected",
    type: "stdio",
    command: "npx",
    argsText: "-y @fenn-chat/mcp-server@0.1.0 serve",
    otherServers: [],
  });
  const failed = parseMcpGetOutput(FAILED, "", 0);
  assert.equal(failed.scope, "local");
  assert.equal(failed.status, "failed");
  const http = parseMcpGetOutput(HTTP, "", 0);
  assert.equal(http.scope, "project");
  assert.equal(http.status, "needs_auth");
  assert.equal(http.type, "http");
  const missing = parseMcpGetOutput(MISSING, "", 1);
  assert.equal(missing.exists, false);
  assert.deepEqual(missing.otherServers, ["figma", "xcode"]);
  const garbage = parseMcpGetOutput("something unexpected", "", 0);
  assert.equal(garbage.exists, false);
  const missingOnStderr = parseMcpGetOutput("", MISSING, 1);
  assert.equal(missingOnStderr.exists, false);
});

test("version parsing and comparison", () => {
  assert.equal(parseClaudeVersion("2.1.251 (Claude Code)"), "2.1.251");
  assert.equal(parseClaudeVersion("nope"), null);
  assert.ok(compareSemver("2.1.251", "2.0.0") > 0);
  assert.ok(compareSemver("1.9.9", "2.0.0") < 0);
  assert.equal(compareSemver("2.0.0", "2.0.0"), 0);
});

test("the adapter runs documented claude mcp commands without a shell, env flags, or the token", async () => {
  const runner = new RecordingProcessRunner([FAKE_TOKEN]);
  runner.respond("--version", { stdout: "2.1.251 (Claude Code)\n" });
  runner.respond("mcp get fenn", { stdout: MISSING, code: 1 });
  const claude = new ClaudeCliAdapter(runner, { FENN_TOKEN: FAKE_TOKEN, CLAUDE_CONFIG_DIR: "/fake-home" });

  const install = await claude.locate();
  assert.deepEqual(install, { path: "claude", version: "2.1.251", compatible: true });
  const status = await claude.getServer("fenn");
  assert.equal(status.exists, false);
  await claude.addServer(pinnedServerSpec("0.1.0"));
  await claude.addServerJson("fenn", { type: "stdio", command: "node", args: ["x.js"], env: {} });
  await claude.removeServer("fenn");

  assert.deepEqual(
    runner.spawns.map((spawn) => [spawn.file, ...spawn.args].join(" ")),
    [
      "claude --version",
      "claude mcp get fenn",
      "claude mcp add --scope user --transport stdio fenn -- npx -y @fenn-chat/mcp-server@0.1.0 serve",
      'claude mcp add-json fenn {"type":"stdio","command":"node","args":["x.js"],"env":{}} --scope user',
      "claude mcp remove fenn -s user",
    ],
  );
  assert.equal(claude.configPath(), "/fake-home/.claude.json");
});

test("the adapter surfaces claude failures without secrets", async () => {
  const runner = new RecordingProcessRunner([FAKE_TOKEN]);
  runner.respond("--version", { spawnError: "ENOENT", code: null });
  runner.respond("mcp add", { code: 1, stderr: "MCP server fenn already exists in user config" });
  const claude = new ClaudeCliAdapter(runner, {});
  assert.equal(await claude.locate(), null);
  await assert.rejects(claude.addServer(pinnedServerSpec("0.1.0")), /already exists in user config/);
});
