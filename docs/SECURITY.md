# Security

## Data access

Fenn tokens are minted as read-only (`account.read`) or with send access (`account.write`). With a read-only token the server can change nothing. With a send token the one write is `fenn_send_message` (`POST /api/v1/messages`): a plain-text message as the owner, into a conversation the owner is a member of, capped by Fenn at 100 sends per day, recorded with an `origin` marker, and switchable off server-side without touching reads. The tool is annotated as not read-only and requires user interaction, so Claude Code confirms every send. The server exposes no resources, prompts, sampling, roots, filesystem, or shell capabilities. Fenn's API rechecks conversation membership and each person's location, history, and calendar sharing choices server-side on every request; nobody's data is exposed beyond what they share with the account owner.

API reads update Fenn's internal token last-used timestamp and quota accounting. The server adds no analytics, crash reporting, or telemetry.

## Token handling

- Create and revoke tokens in **Fenn → Profile → Remote access**, choosing Read-only or Read & send messages. Tokens never expire; deleting one revokes it immediately. Mint a send token only for an agent you want to be able to speak as you.
- `fenn-mcp setup` and `fenn-mcp rotate` accept the token only through a masked interactive prompt. There is no positional argument, no `--token` option, and no configuration file.
- The token is stored only in the operating-system credential store (macOS Keychain, Windows Credential Manager, Linux Secret Service) under service `fenn-mcp`, account `fenn-remote-access-token`, through `@napi-rs/keyring`. The package never enumerates other credentials and never falls back to a plain-text file.
- The `claude` CLI is executed without a shell and never receives the token in arguments or environment; the registration written to `~/.claude.json` contains no environment values.
- The server sends the token only in the HTTPS `Authorization: Bearer` header to `https://fenn.chat`. `FENN_BASE_URL` exists for development; pointing it elsewhere sends the token to that origin.
- Errors, stderr diagnostics, tool results, and `doctor` output redact the token; `doctor` reports token presence as a boolean and its source (`keychain` or `env`) only. Setup and doctor never print your uid, name, coordinates, messages, or events.
- Never paste a live token into a command argument, issue, log, screenshot, test, or chat.

If a token may have leaked, delete it in Fenn immediately and create a replacement, then run `fenn-mcp rotate`.

## Process trust

An installed local MCP server runs as your user, launched by your MCP client, with the same file and network access you have. Install only versions you trust: releases are published from `github.com/fenn-chat/fenn-mcp` with npm provenance, and the registration is pinned to an exact version rather than `latest`.

## Reporting vulnerabilities

Do not open a public issue containing a token, user data, or exploit details. Contact the Fenn maintainers privately through the security contact published by the Fenn organisation. Revoke any affected token first.
