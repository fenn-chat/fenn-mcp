// Audits the publishable tarball: required files present, nothing private or unexpected, no token-shaped strings.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cache = mkdtempSync(join(tmpdir(), "fenn-mcp-npm-cache-"));
const raw = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
  encoding: "utf8",
  env: { ...process.env, npm_config_cache: cache },
  stdio: ["ignore", "pipe", "ignore"],
});
const result = JSON.parse(raw)[0];
const files = result.files.map((entry) => entry.path).sort();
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

const failures = [];
for (const path of required) if (!files.includes(path)) failures.push(`missing ${path}`);
for (const path of files)
  if (forbiddenPatterns.some((pattern) => pattern.test(path))) failures.push(`unexpected ${path}`);
for (const path of files)
  if (!/^(dist\/|LICENSE$|README\.md$|package\.json$)/.test(path)) failures.push(`unexpected ${path}`);

for (const entry of result.files) {
  if (!/\.(?:js|json|md|txt|d\.ts)$/.test(entry.path)) continue;
  const body = readFileSync(entry.path, "utf8");
  if (/(?:\/Users\/|\/home\/)[^/\s]+\//.test(body)) failures.push(`absolute home path in ${entry.path}`);
  if (/[A-Z]:\\Users\\[^\\\s]+\\/i.test(body)) failures.push(`Windows user path in ${entry.path}`);
  if (/fenn_[A-Za-z0-9_-]{43}/.test(body)) failures.push(`token-shaped value in ${entry.path}`);
  if (new RegExp(["Bul", "les"].join("")).test(body)) failures.push(`private repository reference in ${entry.path}`);
}

if (failures.length) {
  process.stderr.write(`${failures.map((failure) => `- ${failure}`).join("\n")}\n`);
  process.exit(1);
}
process.stdout.write(`Tarball contents valid (${files.length} files, ${result.size} bytes).\n`);
