import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { FENN_READ_TOOL_COUNT, FENN_TOOL_COUNT, FENN_TOOL_NAMES, FENN_TOOLS } from "./schemas.js";

const here = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(
  readFileSync(resolve(here, "../../../test/fixtures/manifest.v1.snapshot.json"), "utf8"),
) as {
  version: string;
  tools: Array<{ name: string; input_schema: Record<string, unknown> }>;
};

function validated(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(validated);
  if (typeof value === "object" && value !== null) {
    const output: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      if (key !== "description") output[key] = validated((value as Record<string, unknown>)[key]);
    }
    return output;
  }
  return value;
}

const forwarded = FENN_TOOLS.filter((tool) => tool.operation.kind === "tool");
const serverNameOf = (tool: (typeof forwarded)[number]) =>
  tool.operation.kind === "tool" ? tool.operation.serverName : null;

test("the sanitized v1 fixture contains exactly the six forwarded server tools, in order", () => {
  assert.equal(manifest.version, "v1");
  assert.deepEqual(
    manifest.tools.map((tool) => tool.name),
    forwarded.map(serverNameOf),
  );
});

for (const spec of forwarded) {
  test(`${spec.name} validation matches the server fixture for ${serverNameOf(spec)}`, () => {
    const server = manifest.tools.find((tool) => tool.name === serverNameOf(spec));
    assert.ok(server);
    assert.deepEqual(validated(spec.inputSchema.properties), validated(server.input_schema.properties));
    assert.deepEqual(
      [...(spec.inputSchema.required ?? [])].sort(),
      [...((server.input_schema.required as string[]) ?? [])].sort(),
    );
    assert.equal(spec.inputSchema.additionalProperties, false);
    assert.equal(spec.inputSchema.type, "object");
  });
}

test("the MCP contract is exactly eight unique fenn_ tools: seven read-only plus the send", () => {
  assert.equal(FENN_TOOL_COUNT, 8);
  assert.equal(FENN_READ_TOOL_COUNT, 7);
  assert.equal(FENN_TOOL_NAMES.length, 8);
  assert.equal(new Set(FENN_TOOL_NAMES).size, 8);
  assert.equal(FENN_TOOL_NAMES[0], "fenn_me");
  assert.equal(FENN_TOOL_NAMES.at(-1), "fenn_send_message");
  assert.equal(FENN_TOOLS.filter((tool) => tool.readOnly).length, 7);
  for (const spec of FENN_TOOLS) {
    assert.match(spec.name, /^fenn_[a-z_]+$/);
    assert.ok(spec.title.startsWith("Fenn: "));
    assert.ok(spec.description.length > 40);
    assert.equal(spec.inputSchema.additionalProperties, false);
    for (const property of Object.values(spec.inputSchema.properties)) {
      assert.equal(typeof property.description, "string", `${spec.name} property lacks a description`);
    }
  }
  const me = FENN_TOOLS.find((tool) => tool.name === "fenn_me");
  assert.deepEqual(me?.inputSchema, { type: "object", properties: {}, additionalProperties: false });
});

test("fenn_send_message mirrors the POST /api/v1/messages contract and is the only non-read-only tool", () => {
  const send = FENN_TOOLS.find((tool) => tool.name === "fenn_send_message");
  assert.ok(send);
  assert.equal(send.readOnly, false);
  assert.deepEqual(send.operation, { kind: "send_message" });
  assert.deepEqual([...(send.inputSchema.required ?? [])].sort(), ["conversation_id", "text"]);
  assert.deepEqual(Object.keys(send.inputSchema.properties).sort(), ["conversation_id", "idempotency_key", "text"]);
  assert.equal(send.inputSchema.properties.conversation_id?.pattern, "^[A-Za-z0-9_-]{1,128}$");
  assert.equal(send.inputSchema.properties.text?.minLength, 1);
  assert.equal(send.inputSchema.properties.text?.maxLength, 4000);
  assert.equal(send.inputSchema.properties.idempotency_key?.pattern, "^[A-Za-z0-9_-]{1,64}$");
  assert.ok(!manifest.tools.some((tool) => tool.name === "send_message"), "the read manifest never lists the send");
});
