// Validates package metadata and the compiled entry points before packing or publishing.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const EXPECTED_TOOLS = [
  "fenn_me",
  "fenn_list_conversations",
  "fenn_get_conversation_messages",
  "fenn_search_messages",
  "fenn_get_member_locations",
  "fenn_get_member_location_history",
  "fenn_get_calendar_events",
  "fenn_send_message",
];

const root = process.cwd();
const packageJson = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
const failures = [];

if (packageJson.name !== "@fenn-chat/mcp-server") failures.push(`unexpected package name ${packageJson.name}`);
if (!/^\d+\.\d+\.\d+$/.test(packageJson.version))
  failures.push(`version must be exact semver, got ${packageJson.version}`);
if (packageJson.type !== "module") failures.push("package must be ESM");
if (packageJson.license !== "MIT") failures.push("license must be MIT");
if (packageJson.bin?.["fenn-mcp"] !== "dist/cli.js") failures.push("bin fenn-mcp must point at dist/cli.js");
if (packageJson.repository?.url !== "git+https://github.com/fenn-chat/fenn-mcp.git")
  failures.push("repository url must match the GitHub repo exactly (trusted publishing)");
if (packageJson.publishConfig?.access !== "public" || packageJson.publishConfig?.provenance !== true)
  failures.push("publishConfig must be public with provenance");
if (JSON.stringify(packageJson.files) !== JSON.stringify(["dist", "README.md", "LICENSE"]))
  failures.push("files must be exactly dist, README.md, LICENSE");
if (!packageJson.engines?.node?.startsWith(">=")) failures.push("engines.node must pin a minimum version");
for (const script of ["build", "typecheck", "test", "mcp:validate", "pack:check", "check", "prepack"]) {
  if (typeof packageJson.scripts?.[script] !== "string") failures.push(`missing script ${script}`);
}

const cliSource = await readFile(resolve(root, "dist/cli.js"), "utf8");
if (!cliSource.startsWith("#!/usr/bin/env node")) failures.push("dist/cli.js must start with a node shebang");

const api = await import(pathToFileURL(resolve(root, "dist/index.js")).href);
if (api.PACKAGE_VERSION !== packageJson.version)
  failures.push(`PACKAGE_VERSION ${api.PACKAGE_VERSION} differs from package.json ${packageJson.version}`);
if (JSON.stringify(api.FENN_TOOL_NAMES) !== JSON.stringify(EXPECTED_TOOLS))
  failures.push(`tool names differ: ${api.FENN_TOOL_NAMES}`);
if (api.FENN_TOOL_COUNT !== 8) failures.push("FENN_TOOL_COUNT must be 8");
if (api.FENN_TOOLS.filter((tool) => tool.readOnly).length !== 7) failures.push("exactly seven tools must be read-only");
for (const tool of api.FENN_TOOLS) {
  if (tool.inputSchema.type !== "object" || tool.inputSchema.additionalProperties !== false)
    failures.push(`${tool.name} schema is not a strict object`);
  if (!tool.title || !tool.description) failures.push(`${tool.name} lacks a title or description`);
}
if (typeof api.createFennServer !== "function") failures.push("dist/index.js does not export createFennServer");

if (failures.length) {
  process.stderr.write(`${failures.map((failure) => `- ${failure}`).join("\n")}\n`);
  process.exit(1);
}
process.stdout.write(
  `Package metadata and compiled entries are valid (${packageJson.name}@${packageJson.version}, ${api.FENN_TOOL_COUNT} tools).\n`,
);
