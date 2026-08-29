import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { FAKE_TOKEN } from "../test/helpers.js";

const cli = resolve(dirname(fileURLToPath(import.meta.url)), "cli.js");

interface Run {
  stdout: string;
  stderr: string;
  code: number | null;
}

function runServe(env: NodeJS.ProcessEnv, messages: unknown[]): Promise<Run> {
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, [cli, "serve"], {
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", FENN_MCP_KEYRING: "disabled", ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    for (const message of messages) child.stdin.write(`${JSON.stringify(message)}\n`);
    setTimeout(() => child.stdin.end(), 1500);
    const timer = setTimeout(() => child.kill("SIGKILL"), 15_000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolveRun({ stdout, stderr, code });
    });
  });
}

const initialize = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "raw", version: "0" } },
};
const initialized = { jsonrpc: "2.0", method: "notifications/initialized" };

test("serve writes only JSON-RPC to stdout, nothing to stderr at startup, and exits when stdin closes", async () => {
  const run = await runServe({}, [
    initialize,
    initialized,
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "fenn_me", arguments: {} } },
  ]);
  assert.equal(run.code, 0);
  assert.equal(run.stderr.includes("[fenn-mcp]") && !run.stderr.includes("not_configured"), false);
  const lines = run.stdout.split("\n").filter((line) => line.trim() !== "");
  assert.ok(lines.length >= 3, `expected responses, got: ${run.stdout}`);
  const parsed = lines.map(
    (line) => JSON.parse(line) as { jsonrpc: string; id?: number; result?: { tools?: unknown[]; isError?: boolean } },
  );
  for (const message of parsed) assert.equal(message.jsonrpc, "2.0");
  const list = parsed.find((message) => message.id === 2);
  assert.equal(list?.result?.tools?.length, 8);
  const call = parsed.find((message) => message.id === 3);
  assert.equal(call?.result?.isError, true);
  assert.equal(run.stderr.split("\n").filter((line) => line.includes("[fenn-mcp]")).length, 1, run.stderr);
});

test("a malformed FENN_TOKEN produces exactly one stderr notice and the token never reaches stdout or stderr", async () => {
  const run = await runServe({ FENN_TOKEN: "fenn_not-valid" }, [initialize, initialized]);
  assert.equal(run.code, 0);
  assert.match(run.stderr, /FENN_TOKEN is set but malformed/);
  const ok = await runServe({ FENN_TOKEN: FAKE_TOKEN }, [initialize, initialized]);
  assert.equal(ok.stderr.trim(), "");
  assert.equal(ok.stdout.includes(FAKE_TOKEN), false);
});
