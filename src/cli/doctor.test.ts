import { strict as assert } from "node:assert";
import { test } from "node:test";
import { makeDeps } from "../../test/fakes/deps.js";
import { assertNoSecret, FAKE_TOKEN, FAKE_TOKEN_2, routeFetch, SAMPLE_ME } from "../../test/helpers.js";
import { pinnedServerSpec, specToEntry } from "../claude/registration.js";
import { collectDoctorReport, formatDoctorText, redactDoctorData } from "./doctor.js";

const PINNED = specToEntry(pinnedServerSpec("0.1.0"));

test("a healthy installation reports every check without secrets or personal data", async () => {
  const deps = makeDeps({ storedToken: FAKE_TOKEN, env: { FENN_TOKEN: FAKE_TOKEN_2 } });
  deps.claude.seed("fenn", PINNED);
  const report = await collectDoctorReport(deps, {});
  const json = JSON.stringify(report);
  assertNoSecret(json, FAKE_TOKEN, FAKE_TOKEN_2, SAMPLE_ME.uid, SAMPLE_ME.name, "latitude", "Etc/UTC");
  assertNoSecret(formatDoctorText(report), FAKE_TOKEN, FAKE_TOKEN_2, SAMPLE_ME.uid, SAMPLE_ME.name);
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.package.name, "@fenn-chat/mcp-server");
  assert.equal(report.package.version, "0.1.0");
  assert.equal(report.credentialProvider.available, true);
  assert.deepEqual(report.token, { configured: true, source: "env", envOverridePresent: true, envMalformed: false });
  assert.equal(report.claude.installed, true);
  assert.equal(report.claude.version, "2.1.251");
  assert.equal(report.claude.compatible, true);
  assert.equal(report.registration.present, true);
  assert.equal(report.registration.pinnedVersion, "0.1.0");
  assert.equal(report.registration.matchesPinned, true);
  assert.equal(report.registration.claudeStatus, "connected");
  assert.deepEqual(report.registration.envKeys, []);
  assert.equal(report.server.starts, true);
  assert.equal(report.server.toolCount, 8);
  assert.equal(report.server.exactlySevenTools, true);
  assert.equal(report.server.verifySource, "registered");
  assert.equal(report.fennMe, "ok");
  assert.deepEqual(report.fennMeDetail, {
    scope: "account.read",
    locationAvailable: true,
    canSend: false,
    retryAfterSeconds: null,
  });
  assert.deepEqual(report.remediation, []);
  assert.match(formatDoctorText(report), /tools: 8\/8 \(exact: yes\)/);
  assert.match(formatDoctorText(report), /can send messages: no/);
});

test("an unconfigured installation gets remediation and the local package is verified", async () => {
  const deps = makeDeps({});
  const report = await collectDoctorReport(deps, {});
  assert.deepEqual(report.token, { configured: false, source: null, envOverridePresent: false, envMalformed: false });
  assert.equal(report.registration.present, false);
  assert.equal(report.server.verifySource, "local");
  assert.deepEqual(report.server.verifyCommand, ["/fake/node", "/fake/dist/cli.js", "serve"]);
  assert.equal(report.fennMe, "not_configured");
  assert.ok(report.remediation.some((line) => line.includes("fenn-mcp setup")));
});

test("token problems map to revoked, rate_limited, error, malformed env, and skipped", async () => {
  const revoked = makeDeps({
    storedToken: FAKE_TOKEN,
    fetch: routeFetch({ "/api/v1/me": { status: 401, body: { error: "invalid_token" } } }).fetchImpl,
  });
  const revokedReport = await collectDoctorReport(revoked, {});
  assert.equal(revokedReport.fennMe, "revoked");
  assert.ok(revokedReport.remediation.some((line) => /rotate/.test(line)));

  const limited = makeDeps({
    storedToken: FAKE_TOKEN,
    fetch: routeFetch({ "/api/v1/me": { status: 429, body: { error: "quota_exceeded", retryAfterSeconds: 12 } } })
      .fetchImpl,
  });
  const limitedReport = await collectDoctorReport(limited, {});
  assert.equal(limitedReport.fennMe, "rate_limited");
  assert.equal(limitedReport.fennMeDetail.retryAfterSeconds, 12);

  const failing = (async () => {
    throw new Error("boom");
  }) as unknown as typeof fetch;
  const errored = await collectDoctorReport(makeDeps({ storedToken: FAKE_TOKEN, fetch: failing }), {});
  assert.equal(errored.fennMe, "error");

  const malformed = await collectDoctorReport(makeDeps({ env: { FENN_TOKEN: "fenn_bad" } }), {});
  assert.equal(malformed.token.envMalformed, true);
  assert.equal(malformed.token.configured, false);

  const skipped = await collectDoctorReport(makeDeps({ storedToken: FAKE_TOKEN }), { skipLive: true });
  assert.equal(skipped.fennMe, "skipped");
  assert.equal(skipped.server.starts, null);
  assert.equal(skipped.registration.claudeStatus, null);
});

test("wrong tool counts, latest pins, foreign entries, and missing Claude are diagnosed", async () => {
  const six = makeDeps({ storedToken: FAKE_TOKEN });
  six.claude.seed("fenn", PINNED);
  six.verifier.toolNames = six.verifier.toolNames.slice(0, 7).concat(["fenn_extra"]);
  const sixReport = await collectDoctorReport(six, {});
  assert.equal(sixReport.server.exactlySevenTools, false);
  assert.deepEqual(sixReport.server.missing, ["fenn_send_message"]);
  assert.deepEqual(sixReport.server.unexpected, ["fenn_extra"]);

  const latest = makeDeps({ storedToken: FAKE_TOKEN });
  latest.claude.seed("fenn", {
    type: "stdio",
    command: "npx",
    args: ["-y", "@fenn-chat/mcp-server", "serve"],
    env: { SOME_KEY: "v" },
  });
  const latestReport = await collectDoctorReport(latest, {});
  assert.equal(latestReport.registration.pinnedVersion, "latest");
  assert.equal(latestReport.registration.matchesPinned, false);
  assert.deepEqual(latestReport.registration.envKeys, ["SOME_KEY"]);
  assert.ok(latestReport.remediation.some((line) => line.includes('runs "latest"')));
  assertNoSecret(JSON.stringify(latestReport), "SOME_KEY=v");

  const noClaude = makeDeps({});
  noClaude.claude.install = null;
  const noClaudeReport = await collectDoctorReport(noClaude, {});
  assert.equal(noClaudeReport.claude.installed, false);
  assert.ok(noClaudeReport.remediation.some((line) => line.includes("not found on PATH")));

  const failedConnection = makeDeps({ storedToken: FAKE_TOKEN });
  failedConnection.claude.seed("fenn", PINNED);
  failedConnection.claude.connectionStatus = "failed";
  const failedReport = await collectDoctorReport(failedConnection, {});
  assert.equal(failedReport.registration.claudeStatus, "failed");
});

test("redactDoctorData masks secret-looking keys recursively", () => {
  assert.deepEqual(
    redactDoctorData({ token: "x", nested: [{ authorization: "y", ok: 1 }], secretName: "z", password: "p" }),
    {
      token: "[redacted]",
      nested: [{ authorization: "[redacted]", ok: 1 }],
      secretName: "[redacted]",
      password: "[redacted]",
    },
  );
});
