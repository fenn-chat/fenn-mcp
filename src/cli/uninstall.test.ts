import { strict as assert } from "node:assert";
import { test } from "node:test";
import { makeDeps } from "../../test/fakes/deps.js";
import { assertNoSecret, FAKE_TOKEN } from "../../test/helpers.js";
import { pinnedServerSpec, specToEntry } from "../claude/registration.js";
import { runUninstall } from "./uninstall.js";

const PINNED = specToEntry(pinnedServerSpec("0.1.0"));

test("uninstall shows the plan, requires confirmation, and removes only the fenn registration and credential", async () => {
  const deps = makeDeps({ answers: [true], storedToken: FAKE_TOKEN });
  deps.claude.seed("fenn", PINNED);
  deps.claude.seed("other", { type: "http", url: "https://example.invalid" });
  const outcome = await runUninstall(deps, {});
  assert.deepEqual(outcome, { status: "completed", removedRegistration: true, removedCredential: true });
  assert.deepEqual(
    deps.claude.ops.map((op) => op.argv.join(" ")),
    ["mcp remove fenn -s user"],
  );
  assert.equal(deps.claude.registered("fenn"), null);
  assert.deepEqual(deps.claude.registered("other"), { type: "http", url: "https://example.invalid" });
  assert.equal(deps.credentials.peek(), null);
  assert.deepEqual(deps.credentials.log, ["get", "delete"]);
  assert.match(deps.prompter.transcript, /Will remove:/);
  assert.match(deps.prompter.transcript, /Will not: revoke the token in Fenn/);
  assertNoSecret(deps.prompter.transcript, FAKE_TOKEN);
});

test("declining, --yes, nothing-to-remove, and --credential-only", async () => {
  const declined = makeDeps({ answers: [false], storedToken: FAKE_TOKEN });
  declined.claude.seed("fenn", PINNED);
  assert.equal((await runUninstall(declined, {})).status, "cancelled");
  assert.equal(declined.credentials.peek(), FAKE_TOKEN);
  assert.deepEqual(declined.claude.ops, []);

  const yes = makeDeps({ storedToken: FAKE_TOKEN });
  yes.claude.seed("fenn", PINNED);
  assert.equal((await runUninstall(yes, { yes: true })).status, "completed");
  assert.deepEqual(yes.prompter.prompts, []);

  const nothing = makeDeps({});
  assert.deepEqual(await runUninstall(nothing, {}), {
    status: "completed",
    removedRegistration: false,
    removedCredential: false,
  });

  const credentialOnly = makeDeps({ answers: [true], storedToken: FAKE_TOKEN });
  credentialOnly.claude.seed("fenn", PINNED);
  assert.deepEqual(await runUninstall(credentialOnly, { credentialOnly: true }), {
    status: "completed",
    removedRegistration: false,
    removedCredential: true,
  });
  assert.deepEqual(credentialOnly.claude.registered("fenn"), PINNED);
});

test("a foreign fenn server needs a second confirmation that --yes cannot bypass", async () => {
  const foreign = { type: "stdio", command: "node", args: ["/elsewhere.js"], env: { X: "secret-value" } };
  const declined = makeDeps({ answers: [false], storedToken: FAKE_TOKEN });
  declined.claude.seed("fenn", foreign);
  assert.equal((await runUninstall(declined, { yes: true })).status, "cancelled");
  assert.deepEqual(declined.claude.registered("fenn"), foreign);
  assert.equal(declined.credentials.peek(), FAKE_TOKEN);
  assertNoSecret(declined.prompter.transcript, "secret-value");

  const accepted = makeDeps({ answers: [true, true], storedToken: FAKE_TOKEN });
  accepted.claude.seed("fenn", foreign);
  assert.equal((await runUninstall(accepted, {})).status, "completed");
  assert.equal(accepted.claude.registered("fenn"), null);
});

test("a registration removal failure leaves the credential in place", async () => {
  const deps = makeDeps({ answers: [true], storedToken: FAKE_TOKEN });
  deps.claude.seed("fenn", PINNED);
  deps.claude.failOn.add("remove");
  const outcome = await runUninstall(deps, {});
  assert.equal(outcome.status, "failed");
  assert.equal(deps.credentials.peek(), FAKE_TOKEN);
});
