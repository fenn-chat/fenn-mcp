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

/** The seven read tools: read-only, idempotent, scoped to the owner's account. */
export const READ_ONLY_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

/** The send: it creates a message other people see, so it is neither read-only nor idempotent by itself. */
export const SEND_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

/**
 * Claude Code honours this key by asking the user on every call, even in modes that
 * auto-approve other tools; other clients ignore it and fall back to their own policy.
 */
export const REQUIRES_USER_INTERACTION_META = { "anthropic/requiresUserInteraction": true } as const;

async function callFenn(spec: FennToolSpec, client: FennClient, args: unknown, signal: AbortSignal): Promise<unknown> {
  const params = typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {};
  switch (spec.operation.kind) {
    case "me":
      return client.me(signal);
    case "tool":
      return client.callTool(spec.operation.serverName, params, signal);
    case "send_message":
      return client.sendMessage(params, signal);
  }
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
        annotations: { title: spec.title, ...(spec.readOnly ? READ_ONLY_ANNOTATIONS : SEND_ANNOTATIONS) },
        ...(spec.readOnly ? {} : { _meta: { ...REQUIRES_USER_INTERACTION_META } }),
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
