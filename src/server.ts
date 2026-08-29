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
        "Access to the Fenn account owner's location, conversations, messages, and calendars — read-only, except " +
        "fenn_send_message, which sends as the owner and works only with a token that has send access (fenn_me " +
        "reports `capabilities`). Other people's data is limited to what they share with the owner in Fenn. Start " +
        'with fenn_me and fenn_list_conversations to learn ids; prefer a specific conversation_id over "all" to ' +
        "save quota; always show the user the exact text before sending a message.",
    },
  );
  registerFennTools(server, options);
  return server;
}
