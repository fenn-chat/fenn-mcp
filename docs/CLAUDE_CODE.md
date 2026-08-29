# Claude Code

## What `setup` does

```bash
npx @fenn-chat/mcp-server@0.2.0 setup
```

1. Explains the access Claude gets (read-only with a read-only token; with a send token Claude can also send messages as you, asking first; other people's data stays gated by their Fenn sharing choices) and where to create a token (Fenn → Profile → Remote access → + Create token, choosing Read-only or Read & send messages).
2. Checks that the OS credential store is usable and that `claude` is installed (2.0 or later).
3. Reads the token through a masked prompt and checks its shape locally. It is never accepted as an argument or read from a file.
4. Calls `GET https://fenn.chat/api/v1/me` and reports only: authentication OK, the scope, whether location data is available, and whether the token can send messages.
5. Shows the exact change before applying it: the credential location, and the registration command
   ```bash
   claude mcp add --scope user --transport stdio fenn -- npx -y @fenn-chat/mcp-server@0.2.0 serve
   ```
   If a user-scope MCP server named `fenn` already exists with a different command, setup shows it (environment values masked), backs it up, and asks before replacing it; `--yes` never skips that question.
6. Stores the token, registers the server (the `claude` CLI is executed directly, without a shell, without `--env`, and without the token anywhere in its arguments), starts the registered server to confirm it exposes exactly eight tools, and checks that `claude mcp get fenn` reports a connection.
7. Rolls back the registration (restoring any backup) and the credential if any step fails, and prints manual recovery steps without secrets if the rollback itself fails.

The registration is pinned to the exact version that ran setup, never `latest`. Upgrading is `npx @fenn-chat/mcp-server@<new version> setup`, which offers to keep the stored token and re-registers the new pin.

## Registration details

User-scope servers live in `~/.claude.json` (or `$CLAUDE_CONFIG_DIR/.claude.json`) under `mcpServers.fenn`:

```json
{ "type": "stdio", "command": "npx", "args": ["-y", "@fenn-chat/mcp-server@0.2.0", "serve"], "env": {} }
```

`env` is always empty. This package reads that file only to back up an existing entry; the `claude` CLI is the only writer.

A `fenn` server registered at local or project scope (`.mcp.json`) takes precedence inside that project; setup warns about it and `doctor` reports it.

## Tool approval

Claude Code asks before using each tool the first time. Permission rules use the names `mcp__fenn__fenn_me`, `mcp__fenn__fenn_list_conversations`, `mcp__fenn__fenn_get_conversation_messages`, `mcp__fenn__fenn_search_messages`, `mcp__fenn__fenn_get_member_locations`, `mcp__fenn__fenn_get_member_location_history`, `mcp__fenn__fenn_get_calendar_events`, and `mcp__fenn__fenn_send_message` (`mcp__fenn__*` for all of them). The seven read tools are annotated read-only and idempotent.

`fenn_send_message` is different: it is annotated as not read-only and carries `_meta["anthropic/requiresUserInteraction"] = true`, which Claude Code (2.1.199 or later) honours by asking you on **every** call — even in `acceptEdits`, `auto`, or `bypassPermissions` mode, and without a "don't ask again" option. Sending also needs a token minted with send access; with a read-only token the tool returns an error and nothing is sent.

Restart any Claude Code session that was open during setup, rotation, or upgrade, and use `/mcp` to see the server status.

## Manual registration

If you prefer not to run setup, store the token with `fenn-mcp setup` on a machine with Claude Code, or use the `FENN_TOKEN` override described in [OTHER_CLIENTS.md](OTHER_CLIENTS.md), then run the `claude mcp add` command above yourself. Do not pass the token with `--env`: it would be stored in plain text in `~/.claude.json`.

## Removal

```bash
npx @fenn-chat/mcp-server@0.2.0 uninstall
```

removes the user-scope `fenn` registration (`claude mcp remove fenn -s user`) and the credential, after confirmation. Delete the token in Fenn as well if you no longer need it.
