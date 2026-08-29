import { strict as assert } from "node:assert";
import { test } from "node:test";
import { FAKE_TOKEN, FAKE_TOKEN_2 } from "../../test/helpers.js";
import { CredentialUnavailableError, MemoryCredentialProvider } from "./provider.js";
import { resolveToken, TokenResolver } from "./resolve.js";

test("FENN_TOKEN wins over the keychain and is never a silent fallback when malformed", async () => {
  const keychain = new MemoryCredentialProvider(FAKE_TOKEN_2);
  assert.deepEqual(await resolveToken({ FENN_TOKEN: ` ${FAKE_TOKEN} ` }, keychain), {
    status: "configured",
    token: FAKE_TOKEN,
    source: "env",
  });
  assert.deepEqual(await resolveToken({ FENN_TOKEN: "fenn_nope" }, keychain), { status: "env_malformed" });
  assert.deepEqual(keychain.log, [], "the keychain must not be consulted when FENN_TOKEN is set");
});

test("keychain resolution reports configured, not configured, and unavailable states", async () => {
  assert.deepEqual(await resolveToken({}, new MemoryCredentialProvider(FAKE_TOKEN_2)), {
    status: "configured",
    token: FAKE_TOKEN_2,
    source: "keychain",
  });
  assert.deepEqual(await resolveToken({}, new MemoryCredentialProvider(null)), { status: "not_configured" });
  assert.deepEqual(await resolveToken({}, null), { status: "not_configured" });
  assert.deepEqual(await resolveToken({}, new MemoryCredentialProvider("garbage")), { status: "not_configured" });
  const broken = new MemoryCredentialProvider(FAKE_TOKEN);
  broken.failOn.add("get");
  const result = await resolveToken({}, broken);
  assert.equal(result.status, "keychain_unavailable");
});

test("TokenResolver caches success only and can be invalidated", async () => {
  const keychain = new MemoryCredentialProvider(null);
  const resolver = new TokenResolver({}, keychain);
  assert.equal((await resolver.current()).status, "not_configured");
  await keychain.set(FAKE_TOKEN);
  assert.equal((await resolver.current()).status, "configured", "a failed resolution is not cached");
  await keychain.set(FAKE_TOKEN_2);
  const cached = await resolver.current();
  assert.equal(cached.status === "configured" && cached.token, FAKE_TOKEN, "success is cached");
  resolver.invalidate();
  const refreshed = await resolver.current();
  assert.equal(refreshed.status === "configured" && refreshed.token, FAKE_TOKEN_2);
});

test("CredentialUnavailableError carries remediation", () => {
  const error = new CredentialUnavailableError("locked", "unlock it");
  assert.equal(error.remediation, "unlock it");
  assert.equal(error.name, "CredentialUnavailableError");
});
