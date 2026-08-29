import { McpServer } from "@modelcontextprotocol/server";
import { type FennToolDeps, registerFennTools } from "./tools/register.js";
import { PACKAGE_VERSION } from "./version.js";

export type FennServerOptions = FennToolDeps;

/**
 * Builds the transport-agnostic MCP server: exactly seven read-only Fenn tools and nothing else
 * (no resources, prompts, sampling, roots, filesystem, or shell access).
 */
export function createFennServer(options: FennServerOptions): McpServer {
  const server = new McpServer(
    { name: "fenn", title: "Fenn", version: PACKAGE_VERSION },
    {
      capabilities: { tools: {} },
      instructions:
        "Read-only access to the Fenn account owner's location, conversations, messages, and calendars. " +
        "Other people's data is limited to what they share with the owner in Fenn. Start with fenn_me and " +
        'fenn_list_conversations to learn ids; prefer a specific conversation_id over "all" to save quota.',
    },
  );
  registerFennTools(server, options);
  return server;
}
