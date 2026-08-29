import {
  fromJsonSchema,
  type JsonSchemaType,
  type McpServer,
  type ToolAnnotations,
} from "@modelcontextprotocol/server";
import { FennApiError, FennClient } from "../api/client.js";
import { FENN_TOOLS, type FennToolSpec } from "../api/schemas.js";
import type { TokenResolver } from "../credentials/resolve.js";
import { describeFailure, FennNotConfiguredError, toolErrorText } from "./errors.js";

export interface FennToolDeps {
  tokens: Pick<TokenResolver, "current" | "invalidate">;
  fetch?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
  /** Diagnostics sink (stderr in serve mode). Receives status/code lines only. */
  log?: (line: string) => void;
}

/** Every Fenn tool is read-only, idempotent, and scoped to the owner's account. */
export const READ_ONLY_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

async function callFenn(spec: FennToolSpec, client: FennClient, args: unknown, signal: AbortSignal): Promise<unknown> {
  if (spec.serverName === null) return client.me(signal);
  const params = typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {};
  return client.callTool(spec.serverName, params, signal);
}

export function registerFennTools(server: McpServer, deps: FennToolDeps): void {
  const log = deps.log ?? (() => {});
  let warnedUnconfigured = false;

  for (const spec of FENN_TOOLS) {
    server.registerTool(
      spec.name,
      {
        title: spec.title,
        description: spec.description,
        inputSchema: fromJsonSchema<Record<string, unknown>>(spec.inputSchema as unknown as JsonSchemaType),
        annotations: { title: spec.title, ...READ_ONLY_ANNOTATIONS },
      },
      async (args, ctx) => {
        const signal = ctx.mcpReq.signal;
        const resolution = await deps.tokens.current();
        if (resolution.status !== "configured") {
          const error = new FennNotConfiguredError(resolution);
          if (!warnedUnconfigured) {
            warnedUnconfigured = true;
            log(`tool=${spec.name} ${describeFailure(error)}`);
          }
          throw new Error(toolErrorText(error));
        }
        const client = new FennClient({
          token: resolution.token,
          ...(deps.fetch ? { fetch: deps.fetch } : {}),
          ...(deps.baseUrl ? { baseUrl: deps.baseUrl } : {}),
          ...(deps.timeoutMs ? { timeoutMs: deps.timeoutMs } : {}),
        });
        try {
          const result = await callFenn(spec, client, args, signal);
          return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
        } catch (error) {
          if (error instanceof FennApiError && error.status === 401) deps.tokens.invalidate();
          log(`tool=${spec.name} ${describeFailure(error)}`);
          throw new Error(toolErrorText(error));
        }
      },
    );
  }
}
