import { strict as assert } from "node:assert";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readUserScopeEntry, resolveClaudeConfigPath } from "./config.js";

test("the config path honours CLAUDE_CONFIG_DIR and falls back to the home directory", () => {
  assert.equal(
    resolveClaudeConfigPath({ CLAUDE_CONFIG_DIR: "/cfg" }, () => "/home/x"),
    join("/cfg", ".claude.json"),
  );
  assert.equal(
    resolveClaudeConfigPath({}, () => "/home/x"),
    join("/home/x", ".claude.json"),
  );
  assert.equal(
    resolveClaudeConfigPath({ CLAUDE_CONFIG_DIR: "  " }, () => "/home/x"),
    join("/home/x", ".claude.json"),
  );
});

test("readUserScopeEntry reads exactly the named user-scope entry from an isolated config file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "fenn-mcp-config-"));
  const env = { CLAUDE_CONFIG_DIR: dir };
  assert.deepEqual(await readUserScopeEntry("fenn", env), {
    path: join(dir, ".claude.json"),
    readable: true,
    entry: null,
    error: null,
  });

  writeFileSync(
    join(dir, ".claude.json"),
    JSON.stringify({
      mcpServers: {
        fenn: { type: "stdio", command: "npx", args: ["-y", "@fenn-chat/mcp-server@0.1.0", "serve"], env: {} },
        other: { type: "http", url: "https://example.invalid" },
      },
      projects: { "/p": { mcpServers: { fenn: { command: "local" } } } },
    }),
  );
  const found = await readUserScopeEntry("fenn", env);
  assert.equal(found.readable, true);
  assert.deepEqual(found.entry, {
    type: "stdio",
    command: "npx",
    args: ["-y", "@fenn-chat/mcp-server@0.1.0", "serve"],
    env: {},
  });
  assert.equal((await readUserScopeEntry("missing", env)).entry, null);

  writeFileSync(join(dir, ".claude.json"), "{ not json");
  const broken = await readUserScopeEntry("fenn", env);
  assert.equal(broken.readable, false);
  assert.equal(broken.error, "invalid JSON");
});
