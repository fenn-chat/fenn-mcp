import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { FENN_TOOL_COUNT, FENN_TOOL_NAMES, FENN_TOOLS } from "./schemas.js";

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

const forwarded = FENN_TOOLS.filter((tool) => tool.serverName !== null);

test("the sanitized v1 fixture contains exactly the six forwarded server tools, in order", () => {
  assert.equal(manifest.version, "v1");
  assert.deepEqual(
    manifest.tools.map((tool) => tool.name),
    forwarded.map((tool) => tool.serverName),
  );
});

for (const spec of forwarded) {
  test(`${spec.name} validation matches the server fixture for ${spec.serverName}`, () => {
    const server = manifest.tools.find((tool) => tool.name === spec.serverName);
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

test("the MCP contract is exactly seven unique fenn_ tools with descriptions and titles", () => {
  assert.equal(FENN_TOOL_COUNT, 7);
  assert.equal(FENN_TOOL_NAMES.length, 7);
  assert.equal(new Set(FENN_TOOL_NAMES).size, 7);
  assert.equal(FENN_TOOL_NAMES[0], "fenn_me");
  for (const spec of FENN_TOOLS) {
    assert.match(spec.name, /^fenn_[a-z_]+$/);
    assert.ok(spec.title.startsWith("Fenn: "));
    assert.ok(spec.description.length > 40);
    for (const property of Object.values(spec.inputSchema.properties)) {
      assert.equal(typeof property.description, "string", `${spec.name} property lacks a description`);
    }
  }
  const me = FENN_TOOLS.find((tool) => tool.name === "fenn_me");
  assert.deepEqual(me?.inputSchema, { type: "object", properties: {}, additionalProperties: false });
});
