# Other MCP clients

`fenn-mcp serve` is a standard stdio MCP server (protocol revision 2026-07-28, with the 2025 revisions served for older clients). It does not depend on Claude Code.

## Configuration

Any client that launches stdio servers can use:

```json
{
  "mcpServers": {
    "fenn": {
      "command": "npx",
      "args": ["-y", "@fenn-chat/mcp-server@0.2.0", "serve"]
    }
  }
}
```

- Claude Desktop: `claude_desktop_config.json` → `mcpServers`.
- Cursor: `~/.cursor/mcp.json` or the project's `.cursor/mcp.json`.
- MCP Inspector: `npx @modelcontextprotocol/inspector npx -y @fenn-chat/mcp-server@0.2.0 serve`.

Pin the version as shown; the first launch downloads it once.

## Where the token comes from

1. `FENN_TOKEN` in the server's environment, when set. A malformed value is reported as an error; it never falls back to the credential store.
2. Otherwise the OS credential store entry written by `fenn-mcp setup` (service `fenn-mcp`, account `fenn-remote-access-token`).

To store a token without Claude Code, run `npx @fenn-chat/mcp-server@0.2.0 setup` anyway: it validates the token but stops before storing anything if `claude` is missing. In that case use `FENN_TOKEN`, or install Claude Code temporarily. (Storing without Claude Code is planned.)

`FENN_TOKEN` is meant for CI and headless hosts. Be aware that a client configuration file containing `"env": {"FENN_TOKEN": "…"}` stores the token in plain text; prefer exporting it in the process environment that starts the client, and revoke it in Fenn when you are done.

Until a token is available, the server still starts and lists its tools; every tool call returns an error that explains how to configure it.

`fenn_send_message` is the one tool that changes anything. It carries the MCP annotation `readOnlyHint: false` and `_meta["anthropic/requiresUserInteraction"]`; clients other than Claude Code ignore that key, so apply your client's own confirmation policy to it. It only works with a token minted with send access.

## Diagnostics

Diagnostics go to stderr only; stdout carries protocol messages exclusively. `FENN_MCP_DEBUG=1` adds timing lines. `FENN_MCP_KEYRING=disabled` makes the server ignore the OS credential store (use with `FENN_TOKEN`), which is what the test-suite and CI do.
