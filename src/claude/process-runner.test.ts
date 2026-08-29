import { strict as assert } from "node:assert";
import { test } from "node:test";
import { FAKE_TOKEN } from "../../test/helpers.js";
import { childEnv, NodeProcessRunner } from "./process-runner.js";

test("childEnv strips FENN_TOKEN and applies overrides", () => {
  const env = childEnv({ FENN_TOKEN: FAKE_TOKEN, PATH: "/bin" }, { EXTRA: "1" });
  assert.equal(env.FENN_TOKEN, undefined);
  assert.equal(env.PATH, "/bin");
  assert.equal(env.EXTRA, "1");
});

test("the runner executes without a shell and reports spawn failures and exit codes", async () => {
  const runner = new NodeProcessRunner({ FENN_TOKEN: FAKE_TOKEN, PATH: process.env.PATH ?? "" });
  const echo = await runner.run(process.execPath, [
    "-e",
    "process.stdout.write(process.argv[1] + (process.env.FENN_TOKEN ?? '-'))",
    "a b;$X",
  ]);
  assert.equal(echo.code, 0);
  assert.equal(echo.stdout, "a b;$X-", "arguments are passed verbatim and FENN_TOKEN is absent");
  const failing = await runner.run(process.execPath, ["-e", "process.exit(3)"]);
  assert.equal(failing.code, 3);
  const missing = await runner.run("definitely-not-a-real-executable-fenn", []);
  assert.equal(missing.spawnError, "ENOENT");
  const slow = await runner.run(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], { timeoutMs: 100 });
  assert.equal(slow.timedOut, true);
});
