export {
  assertTokenShape,
  DEFAULT_BASE_URL,
  FennApiError,
  type FennApiIssue,
  FennClient,
  type FennClientOptions,
  isTokenShaped,
  TOKEN_PATTERN,
  TOKEN_SCOPE,
} from "./api/client.js";
export {
  FENN_TOOL_COUNT,
  FENN_TOOL_NAMES,
  FENN_TOOLS,
  type FennInputSchema,
  type FennToolName,
  type FennToolSpec,
} from "./api/schemas.js";
export { KeyringCredentialProvider } from "./credentials/keyring.js";
export {
  type CredentialAvailability,
  type CredentialProvider,
  type CredentialProviderInfo,
  CredentialUnavailableError,
  KEYRING_ACCOUNT,
  KEYRING_SERVICE,
  MemoryCredentialProvider,
} from "./credentials/provider.js";
export { resolveToken, type TokenResolution, TokenResolver } from "./credentials/resolve.js";
export { createFennServer, type FennServerOptions } from "./server.js";
export { READ_ONLY_ANNOTATIONS, registerFennTools } from "./tools/register.js";
export { PACKAGE_NAME, PACKAGE_VERSION, PINNED_SPEC } from "./version.js";
