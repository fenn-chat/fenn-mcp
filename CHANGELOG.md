# Changelog

All notable changes follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses semantic versioning.

## [Unreleased]

## [0.1.0] - 2026-08-28

### Added

- Local stdio MCP server exposing exactly seven read-only Fenn tools (`fenn_me`, `fenn_list_conversations`, `fenn_get_conversation_messages`, `fenn_search_messages`, `fenn_get_member_locations`, `fenn_get_member_location_history`, `fenn_get_calendar_events`) with input schemas identical to Fenn's v1 remote-access contract.
- `fenn-mcp setup`: masked token prompt, remote validation, storage in the operating-system credential store, pinned user-scope registration with Claude Code, verification of the seven tools, and transactional rollback.
- `fenn-mcp doctor` (with `--json`), `fenn-mcp rotate`, and `fenn-mcp uninstall`.
- `FENN_TOKEN` as an explicit advanced/CI override that is never written to any configuration file.
- Isolated package, tarball, MCP, and repository-scan validation; CI on Node 22 and 24; provenance-based release workflow.
