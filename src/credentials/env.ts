import { isTokenShaped } from "../api/client.js";
import {
  type CredentialAvailability,
  type CredentialProvider,
  type CredentialProviderInfo,
  KEYRING_ACCOUNT,
} from "./provider.js";

export const TOKEN_ENV = "FENN_TOKEN";

/** Read-only provider over the explicit `FENN_TOKEN` override (advanced/CI use). */
export class EnvCredentialProvider implements CredentialProvider {
  constructor(private readonly env: NodeJS.ProcessEnv) {}

  describe(): CredentialProviderInfo {
    return {
      kind: "env",
      backend: `environment variable ${TOKEN_ENV}`,
      service: "-",
      account: KEYRING_ACCOUNT,
      writable: false,
    };
  }

  async isAvailable(): Promise<CredentialAvailability> {
    return this.env[TOKEN_ENV] === undefined
      ? { available: false, reason: `${TOKEN_ENV} is not set`, remediation: `export ${TOKEN_ENV}` }
      : { available: true };
  }

  async get(): Promise<string | null> {
    const value = this.env[TOKEN_ENV];
    return isTokenShaped(value) ? value : null;
  }

  async set(): Promise<void> {
    throw new Error(`${TOKEN_ENV} is read-only; unset it or run fenn-mcp setup to use the OS credential store`);
  }

  async delete(): Promise<boolean> {
    throw new Error(`${TOKEN_ENV} is read-only; unset it in the environment that launched this process`);
  }
}
