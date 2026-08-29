/** Stable, clearly scoped names for the single OS credential this package owns. */
export const KEYRING_SERVICE = "fenn-mcp";
export const KEYRING_ACCOUNT = "fenn-remote-access-token";

export type CredentialAvailability = { available: true } | { available: false; reason: string; remediation: string };

export interface CredentialProviderInfo {
  kind: "keychain" | "env" | "memory";
  /** Human label, e.g. "macOS Keychain". */
  backend: string;
  service: string;
  account: string;
  writable: boolean;
}

/**
 * The only credential operations the package needs. There is deliberately no method that
 * enumerates or searches credentials: providers touch exactly one entry.
 */
export interface CredentialProvider {
  describe(): CredentialProviderInfo;
  isAvailable(): Promise<CredentialAvailability>;
  /** The stored token, or `null` when none is stored. Throws `CredentialUnavailableError` when the store cannot be used. */
  get(): Promise<string | null>;
  set(token: string): Promise<void>;
  /** `true` when an entry was removed, `false` when nothing was stored. */
  delete(): Promise<boolean>;
}

export class CredentialUnavailableError extends Error {
  readonly remediation: string;

  constructor(message: string, remediation: string) {
    super(message);
    this.name = "CredentialUnavailableError";
    this.remediation = remediation;
  }
}

/** In-memory provider for tests and for the `serve --keyring disabled` mode. */
export class MemoryCredentialProvider implements CredentialProvider {
  private value: string | null;
  available = true;
  failOn: Set<"get" | "set" | "delete"> = new Set();
  readBackMismatch = false;
  readonly log: string[] = [];

  constructor(initial: string | null = null) {
    this.value = initial;
  }

  describe(): CredentialProviderInfo {
    return {
      kind: "memory",
      backend: "in-memory (tests)",
      service: KEYRING_SERVICE,
      account: KEYRING_ACCOUNT,
      writable: true,
    };
  }

  async isAvailable(): Promise<CredentialAvailability> {
    return this.available
      ? { available: true }
      : { available: false, reason: "memory store disabled", remediation: "enable the memory store" };
  }

  async get(): Promise<string | null> {
    this.log.push("get");
    if (this.failOn.has("get")) throw new CredentialUnavailableError("memory get failed", "retry");
    return this.value;
  }

  async set(token: string): Promise<void> {
    this.log.push("set");
    if (this.failOn.has("set")) throw new CredentialUnavailableError("memory set failed", "retry");
    this.value = this.readBackMismatch ? `${token.slice(0, -1)}x` : token;
  }

  async delete(): Promise<boolean> {
    this.log.push("delete");
    if (this.failOn.has("delete")) throw new CredentialUnavailableError("memory delete failed", "retry");
    const had = this.value !== null;
    this.value = null;
    return had;
  }

  /** Test-only peek that bypasses the operation log. */
  peek(): string | null {
    return this.value;
  }
}

/** Used when `FENN_MCP_KEYRING=disabled`: reports the store as intentionally unavailable and never stores anything. */
export class DisabledCredentialProvider implements CredentialProvider {
  describe(): CredentialProviderInfo {
    return {
      kind: "keychain",
      backend: "disabled (FENN_MCP_KEYRING=disabled)",
      service: KEYRING_SERVICE,
      account: KEYRING_ACCOUNT,
      writable: false,
    };
  }

  async isAvailable(): Promise<CredentialAvailability> {
    return {
      available: false,
      reason: "the OS credential store is disabled by FENN_MCP_KEYRING=disabled",
      remediation: "Unset FENN_MCP_KEYRING to use the OS credential store, or export FENN_TOKEN.",
    };
  }

  async get(): Promise<string | null> {
    return null;
  }

  async set(): Promise<void> {
    throw new CredentialUnavailableError("the OS credential store is disabled", "Unset FENN_MCP_KEYRING.");
  }

  async delete(): Promise<boolean> {
    return false;
  }
}
