import { strict as assert } from "node:assert";
import { test } from "node:test";
import { makeDeps } from "../../test/fakes/deps.js";
import { FAKE_TOKEN, FAKE_TOKEN_2, routeFetch, SAMPLE_ME } from "../../test/helpers.js";
import { pinnedServerSpec, specToEntry } from "../claude/registration.js";
import { runRotate } from "./rotate.js";

test("rotate requires a stored credential", async () => {
  const deps = makeDeps({ answers: [FAKE_TOKEN] });
  const outcome = await runRotate(deps);
  assert.equal(outcome.status === "failed" && outcome.exitCode, 2);
  assert.deepEqual(deps.prompter.prompts, []);
});

test("rotate always prompts, validates the replacement first, keeps a matching registration, and reminds about the old token", async () => {
  const deps = makeDeps({ answers: [FAKE_TOKEN_2, true], storedToken: FAKE_TOKEN });
  deps.claude.seed("fenn", specToEntry(pinnedServerSpec("0.1.0")));
  const outcome = await runRotate(deps);
  assert.deepEqual(outcome, {
    status: "completed",
    credentialAction: "replaced",
    registrationAction: "unchanged",
    locationAvailable: true,
  });
  assert.equal(deps.credentials.peek(), FAKE_TOKEN_2);
  assert.deepEqual(deps.claude.ops, []);
  assert.equal(deps.verifier.targets.length, 1);
  assert.match(deps.prompter.transcript, /delete the old token/);
  assert.equal(deps.prompter.prompts[0]?.startsWith("password:"), true);
});

test("rotate with a rejected token keeps the old credential", async () => {
  const { fetchImpl } = routeFetch({ "/api/v1/me": { status: 401, body: { error: "invalid_token" } } });
  const deps = makeDeps({ answers: [FAKE_TOKEN_2], storedToken: FAKE_TOKEN, fetch: fetchImpl });
  const outcome = await runRotate(deps);
  assert.equal(outcome.status, "failed");
  assert.equal(deps.credentials.peek(), FAKE_TOKEN);
});

test("rotate re-registers (with consent) when the registration pins another version", async () => {
  const deps = makeDeps({
    answers: [FAKE_TOKEN_2, true, true],
    storedToken: FAKE_TOKEN,
    fetch: routeFetch({ "/api/v1/me": { status: 200, body: SAMPLE_ME } }).fetchImpl,
  });
  deps.claude.seed("fenn", {
    type: "stdio",
    command: "npx",
    args: ["-y", "@fenn-chat/mcp-server@0.0.1", "serve"],
    env: {},
  });
  const outcome = await runRotate(deps);
  assert.equal(outcome.status === "completed" && outcome.registrationAction, "replaced");
  assert.deepEqual(deps.claude.registered("fenn"), specToEntry(pinnedServerSpec("0.1.0")));
});
