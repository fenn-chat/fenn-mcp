// Minimal stdio MCP server exposing six of the seven Fenn tool names (verifier negative case).
import { fromJsonSchema, McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

const names = [
  "fenn_me",
  "fenn_list_conversations",
  "fenn_get_conversation_messages",
  "fenn_search_messages",
  "fenn_get_member_locations",
  "fenn_get_member_location_history",
];
serveStdio(() => {
  const server = new McpServer({ name: "six", version: "0.0.0" }, { capabilities: { tools: {} } });
  for (const name of names) {
    server.registerTool(
      name,
      {
        description: name,
        inputSchema: fromJsonSchema({ type: "object", properties: {}, additionalProperties: false }),
      },
      async () => ({ content: [{ type: "text", text: "{}" }] }),
    );
  }
  return server;
});
