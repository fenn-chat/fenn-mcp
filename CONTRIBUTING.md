# Contributing

Requirements: a supported Node 22 or 24 LTS release (`>=22.22.3`). Claude Code is only needed for the opt-in end-to-end check.

```bash
npm ci
npm run check
```

`check` runs Biome, the TypeScript checks, the unit/integration tests, the MCP smoke test against the compiled server, the tarball audit, an isolated install of the packed tarball, and the repository secret scan. Tests never touch the real keychain, Claude Code configuration, a real token, or the production Fenn API: HTTP is stubbed, the credential store is an in-memory fake, and the `claude` CLI is a recording fake that fails the test if a token ever reaches a child process.

Keep the integration read-only. Never commit a real Fenn token, API response, user id, location, message, calendar event, private repository file, or production data. Tests must use unmistakably fake deterministic values (`test/helpers.ts`).

## Layout

| Directory | Responsibility |
| --- | --- |
| `src/api/` | Fenn HTTP client and the eight tool specs (JSON Schema literals mirroring the v1 contract; the send is a fixed route, not a manifest tool) |
| `src/tools/`, `src/server.ts` | Tool registration on an `McpServer`; transport-agnostic so another transport can reuse it |
| `src/serve.ts` | stdio transport wiring; stdout is protocol-only, diagnostics go to stderr |
| `src/credentials/` | `CredentialProvider` interface, `@napi-rs/keyring` implementation, `FENN_TOKEN` override, resolution order |
| `src/claude/` | `claude mcp` adapter (no shell, no token in argv/env), `.claude.json` reader, pinned registration helpers |
| `src/verify/` | Spawns a server with the official MCP client and checks `tools/list` |
| `src/cli/` | `setup`, `rotate`, `doctor`, `uninstall` orchestration with injected dependencies |
| `scripts/` | Validation used by `npm run check` and the release workflow |

## Developing against a local checkout

`fenn-mcp setup --local` (hidden flag) registers `node <this checkout>/dist/cli.js serve` with Claude Code instead of the pinned npm package, so the whole setup flow can be exercised before a version exists on npm. Everything else (keychain storage, verification, rollback) behaves exactly as in the published package.

`FENN_MCP_E2E=1 node scripts/claude-e2e.mjs` runs the real `claude mcp add/get/remove` commands inside a temporary `CLAUDE_CONFIG_DIR`; it hashes your real `~/.claude.json` before and after and fails if it changed.

Useful environment variables while developing: `FENN_MCP_KEYRING=disabled` (never touch the OS store), `FENN_BASE_URL` (non-production Fenn origin for `serve`/`doctor`/setup validation; never registered with Claude), `FENN_MCP_DEBUG=1` (timing lines on stderr).

## Updating the API schema fixture

`test/fixtures/manifest.v1.snapshot.json` is the minimal public projection of Fenn's six remote tool input schemas (tool names and `input_schema` only). When the server contract changes:

1. Generate the authoritative v1 manifest in the private Fenn server repository (`GET /api/v1/tools`).
2. Copy only tool names and input schemas into the fixture, without descriptions, implementation details, endpoint secrets, or production output.
3. Review the diff for private paths or data.
4. Update the literals in `src/api/schemas.ts` and run `npm test`; `schemas.test.ts` fails until they match.

`fenn_me` (`GET /api/v1/me`) and `fenn_send_message` (`POST /api/v1/messages`) are fixed routes the manifest never lists; their literals are tested separately.

## Pull requests

Keep changes focused, add tests for behaviour changes, run `npm run check`, and describe security implications. Version and release notes live in `CHANGELOG.md`.

## Releases

npm requires a package to exist before a trusted publisher can be attached, so the first version is published by an npm owner by hand:

1. Create the `fenn-chat` organisation on npmjs.com (free) and make sure your account is a member.
2. `npm login`, then from a clean checkout of the release tag: `npm ci && npm run check && npm publish --access public` (2FA prompt).
3. On npmjs.com open the package → Settings → Trusted Publisher → GitHub Actions: organisation `fenn-chat`, repository `fenn-mcp`, workflow `publish.yml`, environment `npm`. Then select "Require two-factor authentication and disallow tokens".
4. Create the GitHub environment `npm` (Settings → Environments) and, optionally, restrict it to the `main` branch.

Every later release is a GitHub Release whose tag equals `v<package.json version>`; `publish.yml` reruns all checks and publishes through OIDC with provenance. Re-running it for a version that already exists is a safe no-op. No long-lived npm token is ever stored in the repository or its secrets.
