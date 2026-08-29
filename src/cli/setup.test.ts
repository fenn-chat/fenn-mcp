import { strict as assert } from "node:assert";
import { test } from "node:test";
import { makeDeps } from "../../test/fakes/deps.js";
import { assertNoSecret, FAKE_TOKEN, FAKE_TOKEN_2, routeFetch, SAMPLE_ME } from "../../test/helpers.js";
import { pinnedServerSpec, specToEntry } from "../claude/registration.js";
import { runSetup } from "./setup.js";
import { CANCELLED } from "./types.js";

const PINNED = specToEntry(pinnedServerSpec("0.1.0"));
const FOREIGN = { type: "stdio", command: "node", args: ["/elsewhere/fenn.js"], env: { OTHER_SECRET: "shh" } };
const ADD_ARGV = "mcp add --scope user --transport stdio fenn -- npx -y @fenn-chat/mcp-server@0.1.0 serve";

function ops(deps: ReturnType<typeof makeDeps>): string[] {
  return deps.claude.ops.map((op) => op.argv.join(" "));
}

test("fresh setup stores the token, registers the pinned command, verifies, and prints example prompts", async () => {
  const { fetchImpl, calls } = routeFetch({ "/api/v1/me": { status: 200, body: SAMPLE_ME } });
  const deps = makeDeps({ answers: [FAKE_TOKEN, true], fetch: fetchImpl });
  const outcome = await runSetup(deps, { mode: "setup" });
  assert.deepEqual(outcome, {
    status: "completed",
    credentialAction: "created",
    registrationAction: "registered",
    locationAvailable: true,
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.init.method, "GET");
  assert.equal((calls[0]?.init.headers as Record<string, string> | undefined)?.Authorization, `Bearer ${FAKE_TOKEN}`);
  assert.equal(deps.credentials.peek(), FAKE_TOKEN);
  assert.deepEqual(ops(deps), [ADD_ARGV]);
  assert.deepEqual(deps.claude.registered("fenn"), PINNED);
  assert.deepEqual(deps.verifier.targets, [
    { command: "npx", args: ["-y", "@fenn-chat/mcp-server@0.1.0", "serve"], source: "registered" },
  ]);
  assert.deepEqual(deps.sharedLog, ["claude:add", "verify"]);

  const transcript = deps.prompter.transcript;
  assertNoSecret(transcript, FAKE_TOKEN, SAMPLE_ME.uid, SAMPLE_ME.name, "latitude");
  assert.match(transcript, /Scope: account\.read/);
  assert.match(transcript, /Location data available: yes/);
  assert.match(transcript, /Can send messages: no/);
  assert.doesNotMatch(transcript, /running ten minutes late/);
  assert.match(
    transcript,
    /claude mcp add --scope user --transport stdio fenn -- npx -y @fenn-chat\/mcp-server@0\.1\.0 serve/,
  );
  assert.match(transcript, /Where am I right now\?/);
  assert.match(transcript, /calendar tomorrow\?/);
  assert.match(transcript, /mcp__fenn__fenn_me/);
});

test("a send-capable token is reported and gets a send example prompt", async () => {
  const { fetchImpl } = routeFetch({
    "/api/v1/me": {
      status: 200,
      body: { ...SAMPLE_ME, scope: "account.write", capabilities: ["read", "send_messages"] },
    },
  });
  const deps = makeDeps({ answers: [FAKE_TOKEN, true], fetch: fetchImpl });
  const outcome = await runSetup(deps, { mode: "setup" });
  assert.equal(outcome.status, "completed");
  assert.match(deps.prompter.transcript, /Scope: account\.write/);
  assert.match(deps.prompter.transcript, /Can send messages: yes \(Claude asks before every send\)/);
  assert.match(deps.prompter.transcript, /running ten minutes late/);
  assertNoSecret(deps.prompter.transcript, FAKE_TOKEN, SAMPLE_ME.uid, SAMPLE_ME.name);
});

test("--yes skips only the final confirmation", async () => {
  const deps = makeDeps({ answers: [FAKE_TOKEN] });
  const outcome = await runSetup(deps, { mode: "setup", yes: true });
  assert.equal(outcome.status, "completed");
  assert.deepEqual(deps.prompter.prompts, ["password:Paste the token from Fenn → Profile → Remote access"]);
});

test("a rejected replacement token preserves the old credential and touches nothing in Claude", async () => {
  const { fetchImpl } = routeFetch({ "/api/v1/me": { status: 401, body: { error: "invalid_token" } } });
  const deps = makeDeps({ answers: [FAKE_TOKEN_2], storedToken: FAKE_TOKEN, fetch: fetchImpl });
  deps.claude.seed("fenn", PINNED);
  const outcome = await runSetup(deps, { mode: "rotate" });
  assert.equal(outcome.status, "failed");
  assert.equal(outcome.status === "failed" && outcome.exitCode, 1);
  assert.equal(deps.credentials.peek(), FAKE_TOKEN);
  assert.deepEqual(ops(deps), []);
  assert.match(deps.prompter.transcript, /Fenn rejected this token/);
  assertNoSecret(deps.prompter.transcript, FAKE_TOKEN, FAKE_TOKEN_2);
});

test("rate limiting during validation is reported with the retry interval and nothing is written", async () => {
  const { fetchImpl } = routeFetch({
    "/api/v1/me": { status: 429, body: { error: "quota_exceeded", retryAfterSeconds: 30 } },
  });
  const deps = makeDeps({ answers: [FAKE_TOKEN], fetch: fetchImpl });
  const outcome = await runSetup(deps, { mode: "setup" });
  assert.equal(outcome.status, "failed");
  assert.match(deps.prompter.transcript, /retry in 30s/);
  assert.equal(deps.credentials.peek(), null);
  assert.deepEqual(ops(deps), []);
});

test("a credential write failure happens before any Claude change", async () => {
  const deps = makeDeps({ answers: [FAKE_TOKEN, true] });
  deps.credentials.failOn.add("set");
  const outcome = await runSetup(deps, { mode: "setup" });
  assert.equal(outcome.status, "failed");
  assert.deepEqual(ops(deps), []);
});

test("a read-back mismatch restores the previous credential", async () => {
  const deps = makeDeps({ answers: [FAKE_TOKEN_2, true], storedToken: FAKE_TOKEN });
  deps.credentials.readBackMismatch = true;
  const outcome = await runSetup(deps, { mode: "rotate" });
  assert.equal(outcome.status, "failed");
  assert.match(outcome.status === "failed" ? outcome.message : "", /did not return the token/);
  // rollback wrote FAKE_TOKEN back; the fake mangles every write, so check the log instead of the value
  assert.deepEqual(deps.credentials.log, ["get", "set", "get", "set"]);
  assert.deepEqual(ops(deps), []);
});

test("a Claude registration failure rolls back the credential and restores the prior registration", async () => {
  const deps = makeDeps({ answers: [FAKE_TOKEN_2, true, true], storedToken: FAKE_TOKEN });
  deps.claude.seed("fenn", FOREIGN);
  deps.claude.failOn.add("add");
  const outcome = await runSetup(deps, { mode: "rotate" });
  assert.equal(outcome.status, "failed");
  assert.equal(outcome.status === "failed" && outcome.exitCode, 1);
  assert.deepEqual(deps.claude.registered("fenn"), FOREIGN, "the previous entry is restored verbatim");
  assert.equal(deps.credentials.peek(), FAKE_TOKEN);
  assert.deepEqual(
    ops(deps).map((argv) => argv.split(" ").slice(0, 2).join(" ")),
    ["mcp remove", "mcp add", "mcp add-json"],
  );
  assertNoSecret(deps.prompter.transcript, FAKE_TOKEN, FAKE_TOKEN_2, "shh");
});

test("registration rollback runs before credential rollback", async () => {
  const deps = makeDeps({ answers: [FAKE_TOKEN, true] });
  deps.verifier.toolNames = deps.verifier.toolNames.slice(0, 6);
  const outcome = await runSetup(deps, { mode: "setup" });
  assert.equal(outcome.status, "failed");
  assert.match(outcome.status === "failed" ? outcome.message : "", /6 tools instead of 7/);
  assert.deepEqual(deps.sharedLog, ["claude:add", "verify", "claude:remove"]);
  assert.equal(deps.credentials.log.at(-1), "delete");
  assert.equal(deps.credentials.peek(), null);
  assert.equal(deps.claude.registered("fenn"), null);
});

test("a failed Claude connection after registration rolls everything back", async () => {
  const deps = makeDeps({ answers: [FAKE_TOKEN, true] });
  deps.claude.connectionStatus = "failed";
  const outcome = await runSetup(deps, { mode: "setup" });
  assert.equal(outcome.status, "failed");
  assert.match(outcome.status === "failed" ? outcome.message : "", /could not connect/);
  assert.equal(deps.claude.registered("fenn"), null);
  assert.equal(deps.credentials.peek(), null);
});

test("an existing foreign fenn server requires explicit consent that --yes cannot bypass", async () => {
  const declined = makeDeps({ answers: [FAKE_TOKEN, false] });
  declined.claude.seed("fenn", FOREIGN);
  const outcome = await runSetup(declined, { mode: "setup", yes: true });
  assert.equal(outcome.status, "cancelled");
  assert.deepEqual(ops(declined), []);
  assert.equal(declined.credentials.peek(), null);
  assert.deepEqual(declined.claude.registered("fenn"), FOREIGN);
  assert.match(declined.prompter.transcript, /OTHER_SECRET=\*\*\*/);
  assertNoSecret(declined.prompter.transcript, "shh");

  const accepted = makeDeps({ answers: [FAKE_TOKEN, true, true] });
  accepted.claude.seed("fenn", FOREIGN);
  const done = await runSetup(accepted, { mode: "setup" });
  assert.deepEqual(done, {
    status: "completed",
    credentialAction: "created",
    registrationAction: "replaced",
    locationAvailable: true,
  });
  assert.deepEqual(
    ops(accepted).map((argv) => argv.split(" ").slice(0, 2).join(" ")),
    ["mcp remove", "mcp add"],
  );
  assert.deepEqual(accepted.claude.registered("fenn"), PINNED);
});

test("an identical existing registration is left untouched while the token is still replaced", async () => {
  const deps = makeDeps({ answers: [FAKE_TOKEN, true] });
  deps.claude.seed("fenn", PINNED);
  const outcome = await runSetup(deps, { mode: "setup" });
  assert.deepEqual(outcome, {
    status: "completed",
    credentialAction: "created",
    registrationAction: "unchanged",
    locationAvailable: true,
  });
  assert.deepEqual(ops(deps), []);
  assert.equal(deps.verifier.targets.length, 1, "verification still runs");
});

test("setup with a working stored token offers to keep it", async () => {
  const deps = makeDeps({ answers: [true, true], storedToken: FAKE_TOKEN });
  const outcome = await runSetup(deps, { mode: "setup" });
  assert.deepEqual(outcome, {
    status: "completed",
    credentialAction: "kept",
    registrationAction: "registered",
    locationAvailable: true,
  });
  assert.deepEqual(deps.credentials.log, ["get"]);
  assert.deepEqual(ops(deps), [ADD_ARGV]);

  const everything = makeDeps({ answers: [true, true], storedToken: FAKE_TOKEN });
  everything.claude.seed("fenn", PINNED);
  const already = await runSetup(everything, { mode: "setup" });
  assert.equal(already.status === "completed" && already.registrationAction, "unchanged");
  assert.match(everything.prompter.transcript, /already configured/);
});

test("setup with a revoked stored token asks for a new one", async () => {
  let attempts = 0;
  const fetchImpl = (async (_input: unknown, init?: RequestInit) => {
    attempts += 1;
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? "";
    return auth === `Bearer ${FAKE_TOKEN_2}`
      ? new Response(JSON.stringify(SAMPLE_ME), { status: 200 })
      : new Response(JSON.stringify({ error: "invalid_token" }), { status: 401 });
  }) as typeof fetch;
  const deps = makeDeps({ answers: [FAKE_TOKEN_2, true], storedToken: FAKE_TOKEN, fetch: fetchImpl });
  const outcome = await runSetup(deps, { mode: "setup" });
  assert.equal(outcome.status === "completed" && outcome.credentialAction, "replaced");
  assert.equal(attempts, 2);
  assert.equal(deps.credentials.peek(), FAKE_TOKEN_2);
});

test("cancelling at the token or confirmation prompt changes nothing", async () => {
  const atPassword = makeDeps({ answers: [CANCELLED] });
  assert.equal((await runSetup(atPassword, { mode: "setup" })).status, "cancelled");
  const atConfirm = makeDeps({ answers: [FAKE_TOKEN, false] });
  assert.equal((await runSetup(atConfirm, { mode: "setup" })).status, "cancelled");
  for (const deps of [atPassword, atConfirm]) {
    assert.equal(deps.credentials.peek(), null);
    assert.deepEqual(ops(deps), []);
  }
});

test("preflight failures happen before the token prompt is ever shown", async () => {
  const notTty = makeDeps({ answers: [FAKE_TOKEN], isTTY: false });
  assert.equal((await runSetup(notTty, { mode: "setup" })).status === "failed" && 2, 2);
  const noStore = makeDeps({ answers: [FAKE_TOKEN] });
  noStore.credentials.available = false;
  assert.equal((await runSetup(noStore, { mode: "setup" })).status, "failed");
  const noClaude = makeDeps({ answers: [FAKE_TOKEN] });
  noClaude.claude.install = null;
  const missing = await runSetup(noClaude, { mode: "setup" });
  assert.match(missing.status === "failed" ? missing.message : "", /claude.*not found/i);
  const oldClaude = makeDeps({ answers: [FAKE_TOKEN] });
  oldClaude.claude.install = { path: "claude", version: "1.0.0", compatible: false };
  assert.match((await runSetup(oldClaude, { mode: "setup" })).status === "failed" ? "old" : "", /old/);
  const unreadable = makeDeps({ answers: [FAKE_TOKEN] });
  unreadable.claude.seed("fenn", FOREIGN);
  unreadable.claude.readable = false;
  const cannotBackup = await runSetup(unreadable, { mode: "setup" });
  assert.match(cannotBackup.status === "failed" ? cannotBackup.message : "", /could not be read for backup/);
  for (const deps of [notTty, noStore, noClaude, oldClaude, unreadable]) {
    assert.deepEqual(deps.prompter.prompts, [], "no prompt was shown");
    assert.deepEqual(ops(deps), []);
  }
});

test("FENN_TOKEN in the parent environment never reaches Claude and triggers a warning", async () => {
  const deps = makeDeps({ answers: [FAKE_TOKEN, true], env: { FENN_TOKEN: FAKE_TOKEN_2 } });
  const outcome = await runSetup(deps, { mode: "setup" });
  assert.equal(outcome.status, "completed");
  assert.match(deps.prompter.transcript, /FENN_TOKEN is set/);
  assert.deepEqual(deps.claude.registered("fenn")?.env, {});
  assertNoSecret(JSON.stringify(deps.claude.ops), FAKE_TOKEN, FAKE_TOKEN_2);
});

test("a rollback failure prints manual recovery steps with masked environment values", async () => {
  const deps = makeDeps({ answers: [FAKE_TOKEN, true, true] });
  deps.claude.seed("fenn", FOREIGN);
  deps.claude.failOn.add("add-json");
  deps.verifier.error = "spawn failed";
  const outcome = await runSetup(deps, { mode: "setup" });
  assert.equal(outcome.status === "failed" && outcome.exitCode, 3);
  const message = outcome.status === "failed" ? outcome.message : "";
  assert.match(message, /Manual recovery/);
  assert.match(message, /claude mcp remove fenn -s user/);
  assert.match(message, /"OTHER_SECRET":"\*\*\*"/);
  assertNoSecret(message, "shh", FAKE_TOKEN);
  assert.equal(deps.credentials.peek(), null, "credential rollback still ran after the registration restore failed");
});

test("a local (developer) registration verifies the same node command it registered", async () => {
  const deps = makeDeps({ answers: [FAKE_TOKEN, true] });
  const outcome = await runSetup(deps, { mode: "setup", local: true });
  assert.equal(outcome.status, "completed");
  assert.deepEqual(deps.claude.registered("fenn"), {
    type: "stdio",
    command: "/fake/node",
    args: ["/fake/dist/cli.js", "serve"],
    env: {},
  });
  assert.deepEqual(deps.verifier.targets[0], {
    command: "/fake/node",
    args: ["/fake/dist/cli.js", "serve"],
    source: "registered",
  });
});

test("cancelling the keep-stored-token question changes nothing", async () => {
  const deps = makeDeps({ answers: [CANCELLED], storedToken: FAKE_TOKEN });
  const outcome = await runSetup(deps, { mode: "setup" });
  assert.equal(outcome.status, "cancelled");
  assert.equal(deps.credentials.peek(), FAKE_TOKEN);
  assert.deepEqual(ops(deps), []);
  assert.deepEqual(deps.prompter.prompts, ["confirm:Keep the stored token?"]);
});
