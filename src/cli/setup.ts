import { type AccountSummary, FennApiError, FennClient, isTokenShaped, summarizeAccount } from "../api/client.js";
import type { RegisteredServer } from "../claude/config.js";
import {
  describeEntry,
  entryMatchesSpec,
  FENN_SERVER_NAME,
  localServerSpec,
  pinnedServerSpec,
  renderAddCommand,
  type StdioServerSpec,
} from "../claude/registration.js";
import { resolveVerifyTarget } from "../verify/mcp.js";
import * as messages from "./messages.js";
import { Transaction } from "./transaction.js";
import { CANCELLED, type CommandDeps } from "./types.js";

export interface SetupOptions {
  mode: "setup" | "rotate";
  yes?: boolean;
  /** Developer option: register `node <cli.js> serve` from this checkout instead of the pinned npx package. */
  local?: boolean;
}

export type CredentialAction = "created" | "replaced" | "kept";
export type RegistrationAction = "registered" | "replaced" | "unchanged";

export type SetupOutcome =
  | {
      status: "completed";
      credentialAction: CredentialAction;
      registrationAction: RegistrationAction;
      locationAvailable: boolean;
    }
  | { status: "cancelled"; reason: string }
  | { status: "failed"; exitCode: 1 | 2 | 3; message: string };

class SetupError extends Error {}

function describeValidationFailure(error: unknown): string {
  if (error instanceof FennApiError && error.status === 401) {
    return "Fenn rejected this token. Create a new one in Fenn → Profile → Remote access and try again.";
  }
  if (error instanceof FennApiError && error.status === 429) {
    return error.retryAfterSeconds === undefined
      ? "Fenn's rate limit was reached; retry later."
      : `Fenn's rate limit was reached; retry in ${error.retryAfterSeconds}s.`;
  }
  return error instanceof Error ? error.message : String(error);
}

export async function runSetup(deps: CommandDeps, options: SetupOptions): Promise<SetupOutcome> {
  const { prompter } = deps;
  const rotate = options.mode === "rotate";
  const fail = (exitCode: 1 | 2 | 3, message: string): SetupOutcome => {
    prompter.error(message);
    prompter.cancel(exitCode === 3 ? "Setup failed and automatic recovery was incomplete." : "No changes were kept.");
    return { status: "failed", exitCode, message };
  };
  const cancelled = (reason: string): SetupOutcome => {
    prompter.cancel(`${reason} Nothing was changed.`);
    return { status: "cancelled", reason };
  };

  prompter.intro(rotate ? "Fenn MCP · rotate token" : "Fenn MCP · setup");
  prompter.note(messages.INTRO_NOTE, "Before you continue");

  // S0 — preflight: nothing is written until every prerequisite holds.
  if (!deps.isTTY) return fail(2, messages.NOT_TTY);
  const availability = await deps.credentials.isAvailable();
  if (!availability.available) return fail(2, `${availability.reason}\n${availability.remediation}`);
  const backend = deps.credentials.describe().backend;
  const install = await deps.claude.locate();
  if (!install) return fail(2, messages.CLAUDE_MISSING);
  if (!install.compatible) return fail(2, messages.claudeTooOld(install.version));
  prompter.step(`Claude Code ${install.version} found; credential store: ${backend}.`);
  if (deps.env.FENN_TOKEN !== undefined) prompter.warn(messages.ENV_TOKEN_PRESENT);

  let previousToken: string | null;
  try {
    previousToken = await deps.credentials.get();
  } catch (error) {
    return fail(2, error instanceof Error ? error.message : String(error));
  }
  if (rotate && previousToken === null) return fail(2, messages.NOTHING_TO_ROTATE);

  const existing = await deps.claude.readUserScopeEntry(FENN_SERVER_NAME);
  let status: Awaited<ReturnType<typeof deps.claude.getServer>>;
  try {
    status = await deps.claude.getServer(FENN_SERVER_NAME);
  } catch (error) {
    return fail(2, error instanceof Error ? error.message : String(error));
  }
  if (!existing.readable && status.exists && (status.scope === "user" || status.scope === "unknown")) {
    return fail(2, messages.unreadableConfig(existing.path));
  }
  if (status.exists && (status.scope === "local" || status.scope === "project")) {
    prompter.warn(messages.shadowedRegistration(status.scope));
  }

  const spec: StdioServerSpec = options.local
    ? localServerSpec(deps.nodePath, deps.cliPath)
    : pinnedServerSpec(deps.packageVersion);
  const clientFor = (token: string) =>
    new FennClient({
      token,
      fetch: deps.fetch,
      ...(deps.env.FENN_BASE_URL ? { baseUrl: deps.env.FENN_BASE_URL } : {}),
    });

  // S1 — token: reuse a working stored token in setup mode, otherwise prompt (masked, never echoed).
  let token: string | undefined;
  let credentialAction: CredentialAction = previousToken === null ? "created" : "replaced";
  let summary: AccountSummary | undefined;
  if (!rotate && previousToken !== null) {
    const spinner = prompter.spinner();
    spinner.start("Checking the stored Fenn token");
    let storedWorks = false;
    try {
      summary = summarizeAccount(await clientFor(previousToken).me());
      storedWorks = true;
      spinner.stop("The stored Fenn token still works");
    } catch (error) {
      spinner.stop("The stored Fenn token no longer works");
      prompter.warn(describeValidationFailure(error));
      summary = undefined;
    }
    if (storedWorks) {
      const keep = await prompter.confirm("Keep the stored token?", true);
      if (keep === CANCELLED) return cancelled("Setup cancelled.");
      if (keep) {
        token = previousToken;
        credentialAction = "kept";
      }
    }
  }
  if (token === undefined) {
    summary = undefined;
    const entered = await prompter.password(messages.TOKEN_PROMPT, (value) =>
      isTokenShaped(value.trim()) ? undefined : "That is not a Fenn token (expected fenn_ followed by 43 characters).",
    );
    if (entered === CANCELLED) return cancelled("Setup cancelled.");
    token = entered.trim();
  }

  // S2 — remote validation before anything is stored.
  if (summary === undefined) {
    const spinner = prompter.spinner();
    spinner.start("Checking the token with Fenn");
    try {
      summary = summarizeAccount(await clientFor(token).me());
      spinner.stop("Fenn accepted the token");
    } catch (error) {
      spinner.stop("Fenn did not accept the token");
      return fail(1, describeValidationFailure(error));
    }
  }
  prompter.note(
    `Authentication: OK\nScope: ${summary.scope}\nLocation data available: ${summary.locationAvailable ? "yes" : "no"}\n${messages.sendCapabilityLine(summary.canSend)}`,
    "Fenn account",
  );

  // S3 — plan and consent.
  const registrationAction: RegistrationAction =
    existing.entry === null ? "registered" : entryMatchesSpec(existing.entry, spec) ? "unchanged" : "replaced";
  const plan = [
    `Credential: ${credentialAction === "kept" ? "keep the stored token" : `${credentialAction === "created" ? "store" : "replace"} the token`} in ${messages.credentialLocation(backend)}`,
    registrationAction === "unchanged"
      ? "Claude Code: the user-scope `fenn` MCP server already runs this exact command; it is left as is"
      : `Claude Code: ${registrationAction === "replaced" ? "replace" : "register"} the user-scope \`fenn\` MCP server with\n  ${renderAddCommand(spec)}`,
  ];
  prompter.note(plan.join("\n"), "Planned changes");
  if (registrationAction === "replaced" && existing.entry) {
    prompter.note(describeEntry(existing.entry), "Existing `fenn` server (will be backed up)");
    const replace = await prompter.confirm(
      "Replace the existing `fenn` MCP server? The previous entry is restored automatically if anything fails.",
      false,
    );
    if (replace === CANCELLED || !replace) return cancelled("The existing `fenn` server was kept.");
  }
  if (!options.yes) {
    const proceed = await prompter.confirm("Apply these changes now?", true);
    if (proceed === CANCELLED || !proceed) return cancelled("Setup cancelled.");
  }
  if (credentialAction === "kept" && registrationAction === "unchanged") {
    prompter.outro(`Everything is already configured. ${messages.examplePromptsLine(summary.canSend)}`);
    return { status: "completed", credentialAction, registrationAction, locationAvailable: summary.locationAvailable };
  }

  // S4–S7 — transactional changes with reverse-order rollback.
  const tx = new Transaction();
  const backup: RegisteredServer | null = existing.entry;
  deps.criticalSection?.(true);
  try {
    if (credentialAction !== "kept") {
      const previous = previousToken;
      await deps.credentials.set(token);
      tx.record("credential", async () => {
        if (previous === null) await deps.credentials.delete();
        else await deps.credentials.set(previous);
      });
      const readBack = await deps.credentials.get();
      if (readBack !== token)
        throw new SetupError("The credential store did not return the token that was just written.");
      prompter.step(`Token ${credentialAction === "created" ? "stored" : "replaced"} in ${backend}.`);
    }
    if (registrationAction !== "unchanged") {
      if (backup) {
        await deps.claude.removeServer(FENN_SERVER_NAME);
        tx.record("registration:restore-previous", () => deps.claude.addServerJson(FENN_SERVER_NAME, backup));
      }
      await deps.claude.addServer(spec);
      tx.record("registration:remove-new", () => deps.claude.removeServer(FENN_SERVER_NAME));
      prompter.step("Registered the `fenn` MCP server with Claude Code (user scope).");
    }

    const spinner = prompter.spinner();
    spinner.start("Starting the registered server to verify its eight tools (the first run may download the package)");
    const registered = await deps.claude.readUserScopeEntry(FENN_SERVER_NAME);
    const result = await deps.verifier.verify(resolveVerifyTarget(registered.entry, spec));
    if (!result.ok) {
      spinner.stop("The server did not verify");
      throw new SetupError(messages.verifyFailed(result));
    }
    spinner.stop(`The server exposes exactly ${result.toolNames.length} Fenn tools`);

    const check = await deps.claude.getServer(FENN_SERVER_NAME);
    if (!check.exists) throw new SetupError("Claude Code does not list the `fenn` server after registration.");
    if (check.scope !== "user" && check.scope !== "unknown") {
      throw new SetupError(`Claude Code lists the \`fenn\` server at ${check.scope} scope instead of user scope.`);
    }
    if (check.status === "failed") throw new SetupError(messages.CLAUDE_CONNECT_FAILED);
    if (check.status === "unknown")
      prompter.warn("Claude Code did not report a connection status; run `fenn-mcp doctor` later.");
    else prompter.step("Claude Code connected to the server.");
  } catch (error) {
    const rollback = await tx.rollback();
    deps.criticalSection?.(false);
    const message = error instanceof Error ? error.message : String(error);
    if (rollback.failed.length) {
      const lines = [
        message,
        `Restored: ${rollback.restored.length ? rollback.restored.join(", ") : "nothing"}.`,
        `Failed to restore: ${rollback.failed.map((step) => `${step.label} (${step.error})`).join("; ")}.`,
        "Manual recovery (no secrets are shown here):",
        ...messages.manualRecovery(backup, backend).map((step, index) => `  ${index + 1}. ${step}`),
      ];
      return fail(3, lines.join("\n"));
    }
    return fail(1, message);
  }
  deps.criticalSection?.(false);

  // S8 — done.
  const done = [
    `Authentication: OK · scope ${summary.scope} · location data ${summary.locationAvailable ? "available" : "not reported"}`,
    messages.sendCapabilityLine(summary.canSend),
    messages.approvalNote(),
  ];
  if (rotate) done.push("Now delete the old token in Fenn → Profile → Remote access.");
  prompter.note(done.join("\n\n"), "All set");
  prompter.outro(messages.examplePromptsLine(summary.canSend));
  return { status: "completed", credentialAction, registrationAction, locationAvailable: summary.locationAvailable };
}
