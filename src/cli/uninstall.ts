import { describeEntry, FENN_SERVER_NAME, pinnedVersionOf } from "../claude/registration.js";
import * as messages from "./messages.js";
import { CANCELLED, type CommandDeps } from "./types.js";

export interface UninstallOptions {
  yes?: boolean;
  credentialOnly?: boolean;
}

export type UninstallOutcome =
  | { status: "completed"; removedRegistration: boolean; removedCredential: boolean }
  | { status: "cancelled" }
  | { status: "failed"; exitCode: 1 | 2; message: string };

export async function runUninstall(deps: CommandDeps, options: UninstallOptions): Promise<UninstallOutcome> {
  const { prompter } = deps;
  prompter.intro("Fenn MCP · uninstall");

  const backend = deps.credentials.describe().backend;
  let hasCredential = false;
  try {
    hasCredential = (await deps.credentials.get()) !== null;
  } catch (error) {
    prompter.warn(error instanceof Error ? error.message : String(error));
  }

  const install = options.credentialOnly ? null : await deps.claude.locate();
  const existing = install ? await deps.claude.readUserScopeEntry(FENN_SERVER_NAME) : null;
  const entry = existing?.entry ?? null;
  const foreign = entry !== null && pinnedVersionOf(entry) === null;

  const plan: string[] = [];
  if (entry) plan.push(`Claude Code user-scope MCP server \`${FENN_SERVER_NAME}\`: ${describeEntry(entry)}`);
  if (hasCredential) plan.push(`Fenn token stored in ${messages.credentialLocation(backend)}`);
  if (!plan.length) {
    prompter.outro("Nothing to remove: no `fenn` registration and no stored Fenn token were found.");
    return { status: "completed", removedRegistration: false, removedCredential: false };
  }
  prompter.note(
    `Will remove:\n${plan.map((line) => `- ${line}`).join("\n")}\n\nWill not: revoke the token in Fenn (do that in Fenn → Profile → Remote access), remove other MCP servers, touch other credentials, or clear the npx cache.`,
    "Planned removal",
  );
  if (foreign && entry) {
    prompter.warn("The registered `fenn` server does not run this package.");
    const removeForeign = await prompter.confirm("Remove that unrelated `fenn` server as well?", false);
    if (removeForeign === CANCELLED || !removeForeign) {
      prompter.cancel("Nothing was removed.");
      return { status: "cancelled" };
    }
  }
  if (!options.yes) {
    const proceed = await prompter.confirm("Remove these now?", false);
    if (proceed === CANCELLED || !proceed) {
      prompter.cancel("Nothing was removed.");
      return { status: "cancelled" };
    }
  }

  let removedRegistration = false;
  if (entry) {
    try {
      await deps.claude.removeServer(FENN_SERVER_NAME);
      removedRegistration = true;
      prompter.step("Removed the `fenn` MCP server from Claude Code (user scope).");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      prompter.error(`${message}\nThe stored token was left in place; rerun uninstall after fixing Claude Code.`);
      return { status: "failed", exitCode: 1, message };
    }
  }
  let removedCredential = false;
  if (hasCredential) {
    try {
      removedCredential = await deps.credentials.delete();
      prompter.step(`Removed the Fenn token from ${backend}.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      prompter.error(`${message}\nDelete ${messages.credentialLocation(backend)} by hand.`);
      return { status: "failed", exitCode: 1, message };
    }
  }
  prompter.outro("Done. Remember to delete the token in Fenn → Profile → Remote access if you no longer need it.");
  return { status: "completed", removedRegistration, removedCredential };
}
