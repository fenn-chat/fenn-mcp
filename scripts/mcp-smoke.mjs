// Validates the compiled stdio server with the official MCP client, without any token or keychain access:
// - initialize succeeds and stderr stays empty at startup
// - tools/list returns exactly the eight Fenn tools; the six forwarded reads match the sanitized v1 fixture,
//   the seven reads are annotated read-only, and the send requires user interaction
// - a tool call before setup returns an isError result that points at `fenn-mcp setup`
// - invalid input is rejected locally (isError) before any network access
// - every byte the server writes to stdout is a JSON-RPC message
// - the process exits by itself when stdin closes
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const EXPECTED = [
  "fenn_me",
  "fenn_list_conversations",
  "fenn_get_conversation_messages",
  "fenn_search_messages",
  "fenn_get_member_locations",
  "fenn_get_member_location_history",
  "fenn_get_calendar_events",
  "fenn_send_message",
];
const SERVER_NAMES = {
  fenn_list_conversations: "list_conversations",
  fenn_get_conversation_messages: "get_conversation_messages",
  fenn_search_messages: "search_messages",
  fenn_get_member_locations: "get_conversation_member_locations",
  fenn_get_member_location_history: "get_member_location_history",
  fenn_get_calendar_events: "get_calendar_events",
};

const cli = resolve(process.argv[2] ?? "dist/cli.js");
const env = { ...getDefaultEnvironment(), FENN_MCP_KEYRING: "disabled" };
delete env.FENN_TOKEN;
const failures = [];

function normalized(value) {
  if (Array.isArray(value)) return value.map(normalized);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) if (key !== "description") out[key] = normalized(value[key]);
    return out;
  }
  return value;
}

// 1. Protocol-level checks through the official client.
const client = new Client({ name: "fenn-mcp-smoke", version: "0.0.0" });
const transport = new StdioClientTransport({ command: process.execPath, args: [cli, "serve"], env, stderr: "pipe" });
let stderr = "";
transport.stderr?.on("data", (chunk) => {
  stderr += String(chunk);
});
await client.connect(transport);
const startupStderr = stderr;
if (startupStderr.trim() !== "") failures.push(`stderr not empty at startup: ${startupStderr.trim()}`);
const serverInfo = client.getServerVersion();
if (serverInfo?.name !== "fenn") failures.push(`unexpected server name ${JSON.stringify(serverInfo)}`);

const { tools } = await client.listTools();
const names = tools.map((tool) => tool.name);
if (JSON.stringify(names) !== JSON.stringify(EXPECTED)) failures.push(`tools/list returned ${names.join(", ")}`);
const fixture = JSON.parse(readFileSync(resolve("test/fixtures/manifest.v1.snapshot.json"), "utf8"));
for (const tool of tools) {
  const isSend = tool.name === "fenn_send_message";
  if (tool.annotations?.readOnlyHint !== !isSend) failures.push(`${tool.name} has the wrong readOnlyHint`);
  if (isSend && tool._meta?.["anthropic/requiresUserInteraction"] !== true)
    failures.push("fenn_send_message must require user interaction");
  if (!isSend && tool._meta?.["anthropic/requiresUserInteraction"] !== undefined)
    failures.push(`${tool.name} must not require user interaction`);
  if (tool.inputSchema?.additionalProperties !== false) failures.push(`${tool.name} allows additional properties`);
  const serverName = SERVER_NAMES[tool.name];
  if (!serverName) continue;
  const expected = fixture.tools.find((entry) => entry.name === serverName)?.input_schema;
  if (!expected) {
    failures.push(`fixture has no ${serverName}`);
    continue;
  }
  const ours = normalized({
    properties: tool.inputSchema.properties,
    required: [...(tool.inputSchema.required ?? [])].sort(),
  });
  const theirs = normalized({ properties: expected.properties, required: [...(expected.required ?? [])].sort() });
  if (JSON.stringify(ours) !== JSON.stringify(theirs)) failures.push(`${tool.name} schema differs from the v1 fixture`);
}

const unconfigured = await client.callTool({ name: "fenn_me", arguments: {} });
const text = unconfigured.content?.[0]?.text ?? "";
if (unconfigured.isError !== true || !text.includes("setup"))
  failures.push(`unconfigured call did not guide to setup: ${text}`);

const invalid = await client.callTool({ name: "fenn_search_messages", arguments: { query: "", extra: 1 } });
if (invalid.isError !== true) failures.push("invalid input was not rejected");

await client.close();
if (/fenn_[A-Za-z0-9_-]{43}/.test(stderr)) failures.push("token-shaped value on stderr");

// 2. Raw transport checks: stdout carries only JSON-RPC, and the process exits when stdin closes.
const raw = spawn(process.execPath, [cli, "serve"], { env, stdio: ["pipe", "pipe", "pipe"] });
let rawOut = "";
raw.stdout.on("data", (chunk) => {
  rawOut += String(chunk);
});
raw.stdin.write(
  `${JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "raw", version: "0" } },
  })}\n`,
);
raw.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
raw.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`);
await new Promise((r) => setTimeout(r, 1500));
raw.stdin.end();
const exitCode = await new Promise((resolveExit) => {
  const timer = setTimeout(() => {
    raw.kill("SIGKILL");
    resolveExit("timeout");
  }, 8000);
  raw.on("exit", (code) => {
    clearTimeout(timer);
    resolveExit(code);
  });
});
if (exitCode !== 0) failures.push(`server did not exit cleanly after stdin closed (exit=${exitCode})`);
const lines = rawOut.split("\n").filter((line) => line.trim() !== "");
if (lines.length < 2) failures.push(`expected at least two JSON-RPC responses on stdout, got ${lines.length}`);
for (const line of lines) {
  try {
    const parsed = JSON.parse(line);
    if (parsed.jsonrpc !== "2.0") failures.push(`stdout line is not JSON-RPC: ${line.slice(0, 80)}`);
  } catch {
    failures.push(`stdout line is not JSON: ${line.slice(0, 80)}`);
  }
}

if (failures.length) {
  process.stderr.write(`${failures.map((failure) => `- ${failure}`).join("\n")}\n`);
  process.exit(1);
}
process.stdout.write(
  `MCP smoke test passed: ${names.length} tools, ${lines.length} JSON-RPC stdout lines, clean exit.\n`,
);
