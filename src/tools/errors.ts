import { FennApiError } from "../api/client.js";
import type { TokenResolution } from "../credentials/resolve.js";
import { PINNED_SPEC } from "../version.js";

export const SETUP_COMMAND = `npx -y ${PINNED_SPEC} setup`;
export const ROTATE_COMMAND = `npx -y ${PINNED_SPEC} rotate`;

export class FennNotConfiguredError extends Error {
  readonly resolution: Exclude<TokenResolution, { status: "configured" }>;

  constructor(resolution: Exclude<TokenResolution, { status: "configured" }>) {
    super(notConfiguredText(resolution));
    this.name = "FennNotConfiguredError";
    this.resolution = resolution;
  }
}

export function notConfiguredText(resolution: Exclude<TokenResolution, { status: "configured" }>): string {
  switch (resolution.status) {
    case "env_malformed":
      return `FENN_TOKEN is set but is not a valid Fenn token. Unset it (or fix it), or run \`${SETUP_COMMAND}\` to store a token in the OS credential store.`;
    case "keychain_unavailable":
      return `Fenn's stored token could not be read: ${resolution.reason} ${resolution.remediation} Then retry, or run \`${SETUP_COMMAND}\`.`;
    default:
      return `Fenn is not configured for this MCP server. Run \`${SETUP_COMMAND}\` in a terminal, then retry. (Advanced: set FENN_TOKEN in the environment the MCP client inherits.)`;
  }
}

function isAbort(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

/** Text returned to the model as an `isError` tool result. Never contains the token. */
export function toolErrorText(error: unknown): string {
  if (error instanceof FennNotConfiguredError) return error.message;
  if (error instanceof FennApiError) {
    const lines = [error.message];
    if (error.issues?.length) lines.push(...error.issues.map((issue) => `- ${issue.path}: ${issue.message}`));
    if (error.status === 401) lines.push(`Run \`${ROTATE_COMMAND}\` after creating a new token.`);
    return lines.join("\n");
  }
  if (isAbort(error)) return "Request cancelled.";
  if (error instanceof Error) return error.message;
  return "Fenn request failed.";
}

/** One stderr line per failure: status and code only, never headers, inputs, or results. */
export function describeFailure(error: unknown): string {
  if (error instanceof FennNotConfiguredError) return `status=none code=${error.resolution.status}`;
  if (error instanceof FennApiError) return `status=${error.status} code=${error.code}`;
  if (isAbort(error)) return "status=none code=cancelled";
  if (error instanceof Error) return `status=none code=${error.name}`;
  return "status=none code=unknown";
}
