// Audits the publishable tarball: required files present, nothing private or unexpected, no token-shaped strings.
// The tarball is packed for real into a temporary directory and listed with tar, so the check does not depend on
// the shape of `npm pack --dry-run --json` output (which differed between local runs and the release workflow).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const work = mkdtempSync(join(tmpdir(), "fenn-mcp-tarball-"));
const cache = mkdtempSync(join(tmpdir(), "fenn-mcp-npm-cache-"));
const env = { ...process.env, npm_config_cache: cache };

execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", work], {
  encoding: "utf8",
  env,
  stdio: ["ignore", "pipe", "pipe"],
});
const tarballs = readdirSync(work).filter((name) => name.endsWith(".tgz"));
if (tarballs.length !== 1) {
  process.stderr.write(`expected exactly one tarball in ${work}, found: ${tarballs.join(", ") || "none"}\n`);
  process.exit(1);
}
const tarball = join(work, tarballs[0]);
const size = readFileSync(tarball).length;
const files = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" })
  .split("\n")
  .filter(Boolean)
  .map((entry) => entry.replace(/^package\//, ""))
  .sort();

execFileSync("tar", ["-xzf", tarball, "-C", work]);
// tar extracts into <work>/package; keep the name explicit for readers of the scan below.
const packageDir = join(work, "package");

const required = [
  "LICENSE",
  "README.md",
  "package.json",
  "dist/cli.js",
  "dist/index.js",
  "dist/index.d.ts",
  "dist/server.js",
];
const forbiddenPatterns = [
  /(^|\/)src\//,
  /(^|\/)test\//,
  /(^|\/)scripts\//,
  /(^|\/)docs\//,
  /\.test-dist\//,
  /\.test\.js$/,
  /\.map$/,
  /\.env/i,
  /(^|\/)\.github\//,
  /(^|\/)\.claude/,
  /\.mcp\.json$/,
  /CHANGELOG/,
  /biome\.json$/,
  /tsconfig/,
];
const privateRepo = new RegExp(["Bul", "les"].join(""));

const failures = [];
for (const path of required) if (!files.includes(path)) failures.push(`missing ${path}`);
for (const path of files)
  if (forbiddenPatterns.some((pattern) => pattern.test(path))) failures.push(`unexpected ${path}`);
for (const path of files)
  if (!/^(dist\/|LICENSE$|README\.md$|package\.json$)/.test(path)) failures.push(`unexpected ${path}`);

for (const path of files) {
  if (!/\.(?:js|json|md|txt|d\.ts)$/.test(path)) continue;
  const body = readFileSync(join(packageDir, path), "utf8");
  if (/(?:\/Users\/|\/home\/)[^/\s]+\//.test(body)) failures.push(`absolute home path in ${path}`);
  if (/[A-Z]:\\Users\\[^\\\s]+\\/i.test(body)) failures.push(`Windows user path in ${path}`);
  if (/fenn_[A-Za-z0-9_-]{43}/.test(body)) failures.push(`token-shaped value in ${path}`);
  if (privateRepo.test(body)) failures.push(`private repository reference in ${path}`);
}

rmSync(work, { recursive: true, force: true });
rmSync(cache, { recursive: true, force: true });

if (failures.length) {
  process.stderr.write(`${failures.map((failure) => `- ${failure}`).join("\n")}\n`);
  process.exit(1);
}
process.stdout.write(`Tarball contents valid (${files.length} files, ${size} bytes).\n`);
