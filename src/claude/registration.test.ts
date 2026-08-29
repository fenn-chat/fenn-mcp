import { strict as assert } from "node:assert";
import { test } from "node:test";
import { PACKAGE_VERSION } from "../version.js";
import {
  addArgv,
  describeEntry,
  entryMatchesSpec,
  localServerSpec,
  maskEntry,
  pinnedServerSpec,
  pinnedVersionOf,
  renderAddCommand,
  specToEntry,
} from "./registration.js";

test("the pinned spec always names the exact running version and never latest", () => {
  const spec = pinnedServerSpec(PACKAGE_VERSION);
  assert.deepEqual(spec.args, ["-y", `@fenn-chat/mcp-server@${PACKAGE_VERSION}`, "serve"]);
  assert.equal(spec.command, "npx");
  assert.deepEqual(spec.env, {});
  assert.throws(() => pinnedServerSpec("latest"), /non-exact/);
  assert.throws(() => pinnedServerSpec("^0.1.0"), /non-exact/);
  assert.throws(() => pinnedServerSpec(""), /non-exact/);
});

test("argv and rendered command match the documented claude mcp add form", () => {
  const spec = pinnedServerSpec("0.1.0");
  assert.deepEqual(addArgv(spec), [
    "mcp",
    "add",
    "--scope",
    "user",
    "--transport",
    "stdio",
    "fenn",
    "--",
    "npx",
    "-y",
    "@fenn-chat/mcp-server@0.1.0",
    "serve",
  ]);
  assert.equal(
    renderAddCommand(spec),
    "claude mcp add --scope user --transport stdio fenn -- npx -y @fenn-chat/mcp-server@0.1.0 serve",
  );
  const local = localServerSpec("/usr/local/bin/node", "/opt/some dir/dist/cli.js");
  assert.match(renderAddCommand(local), /'\/opt\/some dir\/dist\/cli.js' serve$/);
});

test("entryMatchesSpec, pinnedVersionOf, describeEntry, and maskEntry", () => {
  const spec = pinnedServerSpec("0.1.0");
  assert.equal(entryMatchesSpec(specToEntry(spec), spec), true);
  assert.equal(entryMatchesSpec({ command: "npx", args: ["-y", "@fenn-chat/mcp-server@0.1.0", "serve"] }, spec), true);
  assert.equal(entryMatchesSpec({ type: "http", url: "https://x" }, spec), false);
  assert.equal(entryMatchesSpec({ command: "npx", args: ["-y", "@fenn-chat/mcp-server@0.0.9", "serve"] }, spec), false);
  assert.equal(entryMatchesSpec({ ...specToEntry(spec), env: { FENN_TOKEN: "x" } }, spec), false);
  assert.equal(entryMatchesSpec(null, spec), false);

  assert.equal(pinnedVersionOf(specToEntry(spec)), "0.1.0");
  assert.equal(pinnedVersionOf({ command: "npx", args: ["-y", "@fenn-chat/mcp-server", "serve"] }), "latest");
  assert.equal(pinnedVersionOf({ command: "npx", args: ["-y", "@fenn-chat/mcp-server@latest", "serve"] }), "latest");
  assert.equal(pinnedVersionOf({ command: "node", args: ["other.js"] }), null);
  assert.equal(pinnedVersionOf(null), null);

  assert.equal(
    describeEntry({ command: "node", args: ["s.js"], env: { SECRET: "value" } }),
    "node s.js (env: SECRET=***)",
  );
  assert.equal(describeEntry({ type: "http", url: "https://x/mcp" }), "http https://x/mcp");
  assert.deepEqual(
    maskEntry({ command: "node", args: ["s.js"], env: { SECRET: "value" }, headers: { Authorization: "b" } }),
    {
      command: "node",
      args: ["s.js"],
      env: { SECRET: "***" },
      headers: { Authorization: "***" },
    },
  );
});
