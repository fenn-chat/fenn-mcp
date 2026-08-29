import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const PACKAGE_NAME = "@fenn-chat/mcp-server";

function readOwnPackageVersion(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 4; depth += 1) {
    try {
      const parsed = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name?: string; version?: string };
      if (parsed.name === PACKAGE_NAME && typeof parsed.version === "string") return parsed.version;
    } catch {
      // keep walking up
    }
    dir = dirname(dir);
  }
  throw new Error(`Could not locate the ${PACKAGE_NAME} package.json`);
}

/** The exact version of the running package; setup pins Claude Code to it. */
export const PACKAGE_VERSION = readOwnPackageVersion();
export const PINNED_SPEC = `${PACKAGE_NAME}@${PACKAGE_VERSION}`;
