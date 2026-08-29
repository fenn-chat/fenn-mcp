// Packs the package, installs the tarball into a throwaway directory, and exercises the installed CLI
// and MCP server there — with the keyring disabled and no token, so nothing on the machine is touched.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const source = resolve(".");
const isolated = mkdtempSync(join(tmpdir(), "fenn-mcp-install-"));
const npmCache = mkdtempSync(join(tmpdir(), "fenn-mcp-npm-cache-"));
const env = {
  ...process.env,
  npm_config_cache: npmCache,
  NO_COLOR: "1",
  FENN_MCP_KEYRING: "disabled",
  CLAUDE_CONFIG_DIR: join(isolated, "claude-config"),
  PATH: process.env.PATH ?? "",
};
delete env.FENN_TOKEN;

function npm(args, cwd) {
  return execFileSync("npm", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

// Build explicitly, pack with scripts disabled into the isolated directory, and find the tarball on disk:
// the shape of `npm pack --json` output differs between npm releases, so it is never parsed here.
execFileSync("npm", ["run", "build", "--silent"], { cwd: source, env, stdio: "ignore" });
npm(["pack", source, "--ignore-scripts", "--pack-destination", isolated], isolated);
const tarballs = readdirSync(isolated).filter((name) => name.endsWith(".tgz"));
if (tarballs.length !== 1)
  throw new Error(`expected one tarball in ${isolated}, found ${tarballs.join(", ") || "none"}`);
const tarball = join(isolated, tarballs[0]);
const pack = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
writeFileSync(
  join(isolated, "package.json"),
  JSON.stringify({ name: "fenn-mcp-isolated", private: true, type: "module" }),
);
npm(["install", "--no-fund", "--no-audit", "--ignore-scripts", tarball], isolated);

const binary = join(isolated, "node_modules", ".bin", "fenn-mcp");
const version = execFileSync(binary, ["--version"], { cwd: isolated, env, encoding: "utf8" }).trim();
if (version !== pack.version) throw new Error(`installed fenn-mcp reports ${version}, expected ${pack.version}`);

const help = execFileSync(binary, ["--help"], { cwd: isolated, env, encoding: "utf8" });
for (const command of ["setup", "doctor", "rotate", "uninstall", "serve"]) {
  if (!help.includes(command)) throw new Error(`fenn-mcp --help does not list ${command}`);
}
if (help.includes("--local")) throw new Error("the developer-only --local flag must stay hidden");

const serverEntry = join(isolated, "node_modules", "@fenn-chat", "mcp-server", "dist", "cli.js");
// An empty PATH proves doctor copes without `claude`; node is invoked directly because the shebang cannot find it either.
const doctorEnv = { ...env, PATH: join(isolated, "empty-path") };
const doctor = JSON.parse(
  execFileSync(process.execPath, [serverEntry, "doctor", "--json", "--skip-live"], {
    cwd: isolated,
    env: doctorEnv,
    encoding: "utf8",
  }),
);
if (
  doctor.token.configured !== false ||
  doctor.credentialProvider.available !== false ||
  doctor.fennMe !== "not_configured"
) {
  throw new Error(`unconfigured doctor report was not safe or complete: ${JSON.stringify(doctor)}`);
}
if (doctor.claude.installed !== false) throw new Error("doctor found a claude binary on an empty PATH");
if (/fenn_[A-Za-z0-9_-]{43}/.test(JSON.stringify(doctor))) throw new Error("token-shaped value in doctor output");

const client = new Client({ name: "fenn-mcp-isolated", version: "0.0.0" });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverEntry, "serve"],
  env: { ...getDefaultEnvironment(), FENN_MCP_KEYRING: "disabled" },
  stderr: "pipe",
});
await client.connect(transport);
const { tools } = await client.listTools();
await client.close();
if (tools.length !== 8) throw new Error(`installed server exposes ${tools.length} tools`);

process.stdout.write(
  `Isolated install of ${pack.name}@${pack.version} passed: CLI works, doctor is redacted, server exposes 8 tools.\n`,
);
