import { isTokenShaped } from "../api/client.js";
import { TOKEN_ENV } from "./env.js";
import { type CredentialProvider, CredentialUnavailableError } from "./provider.js";

export type TokenSource = "env" | "keychain";

export type TokenResolution =
  | { status: "configured"; token: string; source: TokenSource }
  | { status: "not_configured" }
  | { status: "env_malformed" }
  | { status: "keychain_unavailable"; reason: string; remediation: string };

/**
 * `FENN_TOKEN` is authoritative when present: a malformed value is an error rather than a
 * silent fallback to the keychain, so a typo can never switch accounts unnoticed.
 * Without it, the keychain provider is consulted (when one is configured).
 */
export async function resolveToken(
  env: NodeJS.ProcessEnv,
  keychain: CredentialProvider | null,
): Promise<TokenResolution> {
  const fromEnv = env[TOKEN_ENV];
  if (fromEnv !== undefined) {
    return isTokenShaped(fromEnv.trim())
      ? { status: "configured", token: fromEnv.trim(), source: "env" }
      : { status: "env_malformed" };
  }
  if (keychain === null) return { status: "not_configured" };
  try {
    const stored = await keychain.get();
    if (stored === null) return { status: "not_configured" };
    if (!isTokenShaped(stored)) return { status: "not_configured" };
    return { status: "configured", token: stored, source: "keychain" };
  } catch (error) {
    if (error instanceof CredentialUnavailableError) {
      return { status: "keychain_unavailable", reason: error.message, remediation: error.remediation };
    }
    const reason = error instanceof Error ? error.message : String(error);
    return { status: "keychain_unavailable", reason, remediation: "Run `fenn-mcp doctor` for details." };
  }
}

/** Serve-side cache: resolves lazily on first use and only caches success. */
export class TokenResolver {
  private cached: Promise<TokenResolution> | undefined;

  constructor(
    private readonly env: NodeJS.ProcessEnv,
    private readonly keychain: CredentialProvider | null,
  ) {}

  current(): Promise<TokenResolution> {
    if (this.cached) return this.cached;
    const pending = resolveToken(this.env, this.keychain).then((resolution) => {
      if (resolution.status !== "configured") this.cached = undefined;
      return resolution;
    });
    this.cached = pending;
    return pending;
  }

  invalidate(): void {
    this.cached = undefined;
  }
}
