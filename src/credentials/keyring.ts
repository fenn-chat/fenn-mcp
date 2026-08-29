import {
  type CredentialAvailability,
  type CredentialProvider,
  type CredentialProviderInfo,
  CredentialUnavailableError,
  KEYRING_ACCOUNT,
  KEYRING_SERVICE,
} from "./provider.js";

/** The subset of `@napi-rs/keyring` this provider uses. */
export interface KeyringEntry {
  getPassword(): string | null;
  setPassword(password: string): void;
  deletePassword(): boolean;
}

export interface KeyringModule {
  Entry: new (service: string, account: string) => KeyringEntry;
}

export interface KeyringProviderOptions {
  loadModule?: () => Promise<KeyringModule>;
  platform?: NodeJS.Platform;
}

export function keyringBackendLabel(platform: NodeJS.Platform): string {
  switch (platform) {
    case "darwin":
      return "macOS Keychain";
    case "win32":
      return "Windows Credential Manager";
    case "linux":
      return "Secret Service (D-Bus)";
    default:
      return `OS credential store (${platform})`;
  }
}

export function keyringRemediation(platform: NodeJS.Platform): string {
  switch (platform) {
    case "darwin":
      return 'Unlock the login keychain in Keychain Access and allow `node` when macOS asks for access to the "fenn-mcp" item.';
    case "win32":
      return "Windows Credential Manager must be reachable from this account; try again from a regular (non-service) session.";
    case "linux":
      return "Install and unlock a Secret Service provider (for example gnome-keyring or KWallet with a running D-Bus session). Headless hosts can export FENN_TOKEN in the environment that launches the MCP client instead.";
    default:
      return "This platform has no supported credential store; export FENN_TOKEN in the environment that launches the MCP client.";
  }
}

async function defaultLoad(): Promise<KeyringModule> {
  const mod = (await import("@napi-rs/keyring")) as unknown as KeyringModule;
  if (typeof mod.Entry !== "function") throw new Error("@napi-rs/keyring did not export Entry");
  return mod;
}

/**
 * Stores the token in the operating-system credential store through `@napi-rs/keyring`
 * (prebuilt native bindings; macOS Keychain, Windows Credential Manager, Linux Secret Service).
 * Only the single entry `fenn-mcp` / `fenn-remote-access-token` is ever read or written.
 */
export class KeyringCredentialProvider implements CredentialProvider {
  private readonly load: () => Promise<KeyringModule>;
  private readonly platform: NodeJS.Platform;
  private entryPromise: Promise<KeyringEntry> | undefined;

  constructor(options: KeyringProviderOptions = {}) {
    this.load = options.loadModule ?? defaultLoad;
    this.platform = options.platform ?? process.platform;
  }

  describe(): CredentialProviderInfo {
    return {
      kind: "keychain",
      backend: keyringBackendLabel(this.platform),
      service: KEYRING_SERVICE,
      account: KEYRING_ACCOUNT,
      writable: true,
    };
  }

  private entry(): Promise<KeyringEntry> {
    this.entryPromise ??= this.load().then((mod) => new mod.Entry(KEYRING_SERVICE, KEYRING_ACCOUNT));
    return this.entryPromise;
  }

  private unavailable(action: string, error: unknown): CredentialUnavailableError {
    const detail = error instanceof Error ? error.message : String(error);
    return new CredentialUnavailableError(
      `${keyringBackendLabel(this.platform)} could not ${action} the fenn-mcp credential: ${detail}`,
      keyringRemediation(this.platform),
    );
  }

  async isAvailable(): Promise<CredentialAvailability> {
    try {
      const entry = await this.entry();
      entry.getPassword();
      return { available: true };
    } catch (error) {
      const mapped = this.unavailable("open", error);
      return { available: false, reason: mapped.message, remediation: mapped.remediation };
    }
  }

  async get(): Promise<string | null> {
    try {
      const entry = await this.entry();
      return entry.getPassword();
    } catch (error) {
      throw this.unavailable("read", error);
    }
  }

  async set(token: string): Promise<void> {
    let entry: KeyringEntry;
    try {
      entry = await this.entry();
      entry.setPassword(token);
    } catch (error) {
      throw this.unavailable("write", error);
    }
    let stored: string | null;
    try {
      stored = entry.getPassword();
    } catch (error) {
      throw this.unavailable("read back", error);
    }
    if (stored !== token) {
      throw new CredentialUnavailableError(
        `${keyringBackendLabel(this.platform)} did not store the fenn-mcp credential verbatim`,
        keyringRemediation(this.platform),
      );
    }
  }

  async delete(): Promise<boolean> {
    try {
      const entry = await this.entry();
      return entry.deletePassword();
    } catch (error) {
      throw this.unavailable("delete", error);
    }
  }
}
