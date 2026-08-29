import { strict as assert } from "node:assert";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { FENN_TOOL_NAMES } from "../api/schemas.js";
import { pinnedServerSpec } from "../claude/registration.js";
import { resolveVerifyTarget, StdioMcpVerifier } from "./mcp.js";

const here = dirname(fileURLToPath(import.meta.url));
const cli = resolve(here, "../cli.js");
const sixTools = resolve(here, "../../../test/fixtures/six-tools-server.mjs");

test("resolveVerifyTarget prefers the registered entry and falls back to the spec", () => {
  const spec = pinnedServerSpec("0.1.0");
  assert.deepEqual(resolveVerifyTarget({ command: "node", args: ["x.js", "serve"] }, spec), {
    command: "node",
    args: ["x.js", "serve"],
    source: "registered",
  });
  assert.deepEqual(resolveVerifyTarget(null, spec), { command: "npx", args: [...spec.args], source: "pinned" });
});

test("the real verifier spawns this package and finds exactly eight tools without touching the keychain", async () => {
  const verifier = new StdioMcpVerifier({ expectedTools: FENN_TOOL_NAMES, env: { FENN_TOKEN: "should-be-stripped" } });
  const result = await verifier.verify(
    { command: process.execPath, args: [cli, "serve"], source: "local" },
    { timeoutMs: 30_000 },
  );
  assert.equal(result.error, null);
  assert.equal(result.ok, true);
  assert.deepEqual(result.toolNames, [...FENN_TOOL_NAMES]);
});

test("a server with six tools fails verification and a missing command reports an error without throwing", async () => {
  const verifier = new StdioMcpVerifier({ expectedTools: FENN_TOOL_NAMES });
  const six = await verifier.verify(
    { command: process.execPath, args: [sixTools], source: "local" },
    { timeoutMs: 30_000 },
  );
  assert.equal(six.ok, false);
  assert.deepEqual(six.missing, ["fenn_get_calendar_events", "fenn_send_message"]);
  assert.deepEqual(six.unexpected, []);
  const missing = await verifier.verify(
    { command: "definitely-not-a-real-executable-fenn", args: [], source: "local" },
    { timeoutMs: 5_000 },
  );
  assert.equal(missing.ok, false);
  assert.ok(missing.error);
});
