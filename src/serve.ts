import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { isTokenShaped } from "./api/client.js";
import { TOKEN_ENV } from "./credentials/env.js";
import type { CredentialProvider } from "./credentials/provider.js";
import { TokenResolver } from "./credentials/resolve.js";
import { createFennServer } from "./server.js";
import { SETUP_COMMAND } from "./tools/errors.js";
import { PINNED_SPEC } from "./version.js";

export interface ServeDeps {
  env: NodeJS.ProcessEnv;
  stderr: NodeJS.WritableStream;
  keychain: CredentialProvider | null;
  fetch?: typeof fetch;
}

/**
 * Runs the stdio transport. Stdout carries only MCP protocol messages; every diagnostic goes to
 * stderr and never includes tokens, headers, tool inputs, or tool results.
 */
export function runServe(deps: ServeDeps): { close(): Promise<void> } {
  const log = (line: string) => {
    deps.stderr.write(`[fenn-mcp] ${line}\n`);
  };
  const debug = deps.env.FENN_MCP_DEBUG === "1";
  const envToken = deps.env[TOKEN_ENV];
  if (envToken !== undefined && !isTokenShaped(envToken.trim())) {
    log(
      `${TOKEN_ENV} is set but malformed; unset or fix it, or run \`${SETUP_COMMAND}\` to use the OS credential store.`,
    );
  }
  const tokens = new TokenResolver(deps.env, deps.keychain);
  const handle = serveStdio(
    () =>
      createFennServer({
        tokens,
        ...(deps.fetch ? { fetch: deps.fetch } : {}),
        ...(deps.env.FENN_BASE_URL ? { baseUrl: deps.env.FENN_BASE_URL } : {}),
        log: (line) => log(debug ? `${new Date().toISOString()} ${line}` : line),
      }),
    { onerror: (error) => log(`transport error: ${error.name}`) },
  );
  if (debug) log(`${PINNED_SPEC} serving MCP on stdio`);
  return handle;
}
