import { MINIMUM_CLAUDE_VERSION, TESTED_CLAUDE_VERSION } from "../claude/cli.js";
import type { RegisteredServer } from "../claude/config.js";
import { maskEntry } from "../claude/registration.js";
import { KEYRING_ACCOUNT, KEYRING_SERVICE } from "../credentials/provider.js";
import type { VerifyResult } from "../verify/mcp.js";

export const EXAMPLE_PROMPTS = [
  "Where am I right now?",
  "What did I discuss with Alex recently?",
  "What is on my calendar tomorrow?",
] as const;

export const INTRO_NOTE =
  "This gives Claude access to your Fenn account: your location and history, conversations, messages, and " +
  "calendars, plus whatever other people share with you in Fenn. Their sharing choices are enforced by Fenn. " +
  "With a read-only token nothing here can write to Fenn; with a token that has send access, Claude can also send " +
  "messages as you — and asks you before each one.\n\n" +
  "Create a token in Fenn → Profile → Remote access → + Create token. It is shown once; deleting it there revokes " +
  "access immediately.";

export function sendCapabilityLine(canSend: boolean): string {
  return canSend
    ? "Can send messages: yes (Claude asks before every send)"
    : "Can send messages: no (read-only token; mint one with send access to enable fenn_send_message)";
}

export const TOKEN_PROMPT = "Paste the token from Fenn → Profile → Remote access";

export const NOT_TTY =
  "Setup needs an interactive terminal for the masked token prompt. For unattended environments, export FENN_TOKEN " +
  "in the environment that launches `fenn-mcp serve` instead (see docs/OTHER_CLIENTS.md).";

export const CLAUDE_MISSING =
  "The `claude` command was not found on PATH. Install Claude Code (https://claude.com/claude-code) or, for other " +
  "MCP clients, follow docs/OTHER_CLIENTS.md.";

export function claudeTooOld(version: string): string {
  return `Claude Code ${version} is older than the minimum supported ${MINIMUM_CLAUDE_VERSION} (tested with ${TESTED_CLAUDE_VERSION}). Update Claude Code and rerun setup.`;
}

export const ENV_TOKEN_PRESENT =
  "FENN_TOKEN is set in this shell. Any MCP client launched from an environment that inherits it will use that token " +
  "instead of the one stored by setup.";

export const NOTHING_TO_ROTATE = "No Fenn token is stored yet; run `fenn-mcp setup` first.";

export function unreadableConfig(path: string): string {
  return `Claude Code reports an MCP server named "fenn", but its entry in ${path} could not be read for backup. Fix the file or remove the server with \`claude mcp remove fenn -s user\`, then rerun setup.`;
}

export function shadowedRegistration(scope: string): string {
  return `A "fenn" MCP server also exists at ${scope} scope. Inside that project it takes precedence over the user-scope server that setup registers.`;
}

export function credentialLocation(backend: string): string {
  return `${backend} (service "${KEYRING_SERVICE}", account "${KEYRING_ACCOUNT}")`;
}

export function verifyFailed(result: VerifyResult): string {
  if (result.error) return `The registered server could not be verified: ${result.error}`;
  const parts = [`The registered server exposed ${result.toolNames.length} tools instead of 7.`];
  if (result.missing.length) parts.push(`Missing: ${result.missing.join(", ")}.`);
  if (result.unexpected.length) parts.push(`Unexpected: ${result.unexpected.join(", ")}.`);
  return parts.join(" ");
}

export const CLAUDE_CONNECT_FAILED =
  "Claude Code could not connect to the registered server (`claude mcp get fenn` reports a failed connection).";

export function manualRecovery(previousEntry: RegisteredServer | null, backend: string): string[] {
  const steps = [
    `Credential: run \`fenn-mcp uninstall --credential-only\`, or delete the item ${credentialLocation(backend)} by hand; then rerun \`fenn-mcp setup\`.`,
    "Registration: run `claude mcp remove fenn -s user`.",
  ];
  if (previousEntry) {
    steps.push(
      `Restore your previous "fenn" server with \`claude mcp add-json fenn '${JSON.stringify(maskEntry(previousEntry))}' --scope user\` (environment values are shown as *** and must be re-entered). Claude Code also keeps backups of ~/.claude.json under ~/.claude/backups.`,
    );
  }
  return steps;
}

export function approvalNote(): string {
  return (
    "Claude Code asks before using a tool the first time; the eight Fenn tools appear as mcp__fenn__fenn_me, " +
    "mcp__fenn__fenn_list_conversations, and so on. Use /mcp inside Claude Code to see the server, and restart any " +
    "open Claude Code session so it picks up the new server."
  );
}

export const SEND_EXAMPLE_PROMPT = "Tell Alex on Fenn that I'm running ten minutes late";

export function examplePromptsLine(canSend = false): string {
  const prompts = canSend ? [...EXAMPLE_PROMPTS, SEND_EXAMPLE_PROMPT] : [...EXAMPLE_PROMPTS];
  return `Try: ${prompts.map((prompt) => `“${prompt}”`).join(", ")}.`;
}
