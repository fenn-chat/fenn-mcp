import { strict as assert } from "node:assert";
import { test } from "node:test";
import { FAKE_TOKEN } from "../../test/helpers.js";
import { KeyringCredentialProvider, type KeyringEntry, type KeyringModule, keyringBackendLabel } from "./keyring.js";
import { CredentialUnavailableError, KEYRING_ACCOUNT, KEYRING_SERVICE } from "./provider.js";

class FakeEntry implements KeyringEntry {
  static instances: Array<{ service: string; account: string }> = [];
  static value: string | null = null;
  static throwOn: Set<"get" | "set" | "delete"> = new Set();

  constructor(service: string, account: string) {
    FakeEntry.instances.push({ service, account });
  }

  getPassword(): string | null {
    if (FakeEntry.throwOn.has("get")) throw new Error("Platform secure storage failure: no secret service");
    return FakeEntry.value;
  }

  setPassword(password: string): void {
    if (FakeEntry.throwOn.has("set")) throw new Error("write denied");
    FakeEntry.value = password;
  }

  deletePassword(): boolean {
    if (FakeEntry.throwOn.has("delete")) throw new Error("delete denied");
    const had = FakeEntry.value !== null;
    FakeEntry.value = null;
    return had;
  }
}

function provider(platform: NodeJS.Platform = "darwin", load?: () => Promise<KeyringModule>) {
  FakeEntry.instances = [];
  FakeEntry.value = null;
  FakeEntry.throwOn = new Set();
  return new KeyringCredentialProvider({ platform, loadModule: load ?? (async () => ({ Entry: FakeEntry })) });
}

test("the provider only ever opens the fenn-mcp entry and describes its backend", async () => {
  const keyring = provider("darwin");
  assert.deepEqual(keyring.describe(), {
    kind: "keychain",
    backend: "macOS Keychain",
    service: KEYRING_SERVICE,
    account: KEYRING_ACCOUNT,
    writable: true,
  });
  assert.deepEqual(await keyring.isAvailable(), { available: true });
  assert.equal(await keyring.get(), null);
  await keyring.set(FAKE_TOKEN);
  assert.equal(await keyring.get(), FAKE_TOKEN);
  assert.equal(await keyring.delete(), true);
  assert.equal(await keyring.delete(), false);
  assert.deepEqual(FakeEntry.instances, [{ service: "fenn-mcp", account: "fenn-remote-access-token" }]);
});

test("module load failure and backend errors are reported as unavailable with platform remediation", async () => {
  const missing = provider("linux", async () => {
    throw new Error("Cannot find module '@napi-rs/keyring-linux-x64-gnu'");
  });
  const availability = await missing.isAvailable();
  assert.equal(availability.available, false);
  assert.match(availability.available ? "" : availability.remediation, /Secret Service/);
  await assert.rejects(missing.get(), CredentialUnavailableError);

  const denied = provider("linux");
  FakeEntry.throwOn.add("get");
  const probe = await denied.isAvailable();
  assert.equal(probe.available, false);
  assert.match(probe.available ? "" : probe.reason, /Secret Service \(D-Bus\) could not open/);
  await assert.rejects(denied.get(), (error: unknown) => {
    assert.ok(error instanceof CredentialUnavailableError);
    assert.match(error.remediation, /FENN_TOKEN/);
    return true;
  });
});

test("writes are verified by reading back", async () => {
  const keyring = provider("win32");
  FakeEntry.throwOn.add("set");
  await assert.rejects(keyring.set(FAKE_TOKEN), /could not write/);
  FakeEntry.throwOn.delete("set");
  await keyring.set(FAKE_TOKEN);
  assert.equal(FakeEntry.value, FAKE_TOKEN);
  assert.equal(keyringBackendLabel("win32"), "Windows Credential Manager");
  assert.equal(keyringBackendLabel("freebsd"), "OS credential store (freebsd)");
});
