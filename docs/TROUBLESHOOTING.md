# Troubleshooting

Start with:

```bash
npx @fenn-chat/mcp-server@0.2.0 doctor
```

It prints no secrets or personal data, so its output can be shared. `--json` gives the same report as JSON; `--skip-live` skips the network and server-spawn checks.

## 401 or “token revoked”

The token was deleted in Fenn, mistyped, or belongs to another account. Create a new token in **Fenn → Profile → Remote access**, run `npx @fenn-chat/mcp-server@0.2.0 rotate`, and delete any superseded token. A running server picks the new token up on its next call.

## “This token is read-only and cannot send messages”

`fenn_send_message` needs a token minted with send access (Fenn → Profile → Remote access → + Create token → **Read & send messages**). Mint one, run `npx @fenn-chat/mcp-server@0.2.0 rotate`, and check `doctor`: it reports `can send messages: yes`. A `409` means an `idempotency_key` was reused for a different message; `writes_disabled` means Fenn has switched sends off temporarily while reads keep working.

## 429 or quota exceeded

Fenn allows 1000 units per UTC day and 60 per minute, plus at most 100 sent messages per day. Most calls cost 1 unit; a send costs 2; `fenn_search_messages` across all conversations costs 10 (3 for one conversation) and `fenn_get_member_locations` across all conversations costs 3 (1 for one). When the error names a retry interval, wait for it; without one, a cheaper call may still fit today's budget. Repeated retries waste the remaining quota.

## Tools are missing in Claude Code

- Run `doctor`: it checks the registration, the pinned version, and that the server starts with exactly eight tools.
- Restart Claude Code; servers added while a session is open are not picked up until then.
- Open `/mcp` in Claude Code to see the server status and any connection error.
- A `fenn` server at local or project scope (`.mcp.json`) takes precedence inside that project; doctor reports this as `shadowedByScope`.
- If the registration runs `latest` or another version, rerun `setup`; it re-pins the current version.

## The server does not start

- `npx` needs network access the first time it launches a new version; run `npx -y @fenn-chat/mcp-server@0.2.0 serve` in a terminal to see the download or error (press Ctrl-C to stop it).
- Node 22.22.3 or later is required; check `node --version` in the environment Claude Code uses.
- On Linux, `@napi-rs/keyring` needs a prebuilt binary for your platform (x64 and arm64, glibc and musl are shipped) and a Secret Service to read the token.

## Keychain prompts on macOS

The credential is created by the `node` binary that ran setup. If Claude Code launches a different Node (version manager, different PATH), macOS asks whether `node` may access “fenn-mcp”; choose **Always Allow**. Denying it makes tool calls fail with a “stored token could not be read” error until you allow access or run `rotate`.

## Linux without a Secret Service

Setup stops before asking for the token when no Secret Service (GNOME Keyring, KWallet, or another D-Bus secret provider) is available or unlocked. Install and unlock one, or on headless hosts export `FENN_TOKEN` in the environment that launches the MCP client (see [OTHER_CLIENTS.md](OTHER_CLIENTS.md)).

## `FENN_TOKEN` is set

`FENN_TOKEN` outranks the credential store whenever it is present in the server's environment. Doctor shows `token.source: "env"` and `envOverridePresent: true`. Unset it if you meant to use the stored token; a malformed value is reported rather than ignored.

## Setup failed and mentioned manual recovery

Setup restores the previous state automatically. If it reports that restoring failed, follow the printed steps: `fenn-mcp uninstall --credential-only` (or delete the “fenn-mcp” item in your credential manager), `claude mcp remove fenn -s user`, and, if you had a previous `fenn` server, re-add it from the masked JSON shown (re-enter its environment values). Claude Code also keeps backups of `~/.claude.json` under `~/.claude/backups`.

## Windows

Windows Credential Manager is supported by the prebuilt `@napi-rs/keyring` binary but has not been tested with this release. Please report what you find.
