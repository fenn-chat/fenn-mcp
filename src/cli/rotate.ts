import { runSetup, type SetupOptions, type SetupOutcome } from "./setup.js";
import type { CommandDeps } from "./types.js";

/** Rotation is setup that always prompts for a fresh token and validates it before the old one is replaced. */
export function runRotate(deps: CommandDeps, options: Omit<SetupOptions, "mode"> = {}): Promise<SetupOutcome> {
  return runSetup(deps, { ...options, mode: "rotate" });
}
