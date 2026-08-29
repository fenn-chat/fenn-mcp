// Scans every tracked file for things that must never be committed to the public repository.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
  encoding: "utf8",
})
  .split("\0")
  .filter(Boolean);
const checks = [
  { name: "token-shaped value", pattern: /fenn_[A-Za-z0-9_-]{43}/, allow: (file) => file === "scripts/scan-repo.mjs" },
  { name: "absolute home path", pattern: /(?:\/Users\/|\/home\/)[^/\s'"`]+\//, allow: () => false },
  { name: "Windows user path", pattern: /[A-Z]:\\Users\\[^\\\s]+\\/i, allow: () => false },
  { name: "private repository reference", pattern: new RegExp(["Bul", "les"].join("")), allow: () => false },
  { name: "Firebase project id", pattern: /bulle-[0-9a-z]{5}/i, allow: () => false },
  {
    name: "email address",
    pattern: /[A-Za-z0-9._%+-]+@(?!fenn\.chat)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
    allow: (file) => file === "package-lock.json",
  },
  { name: "coordinate-looking literal", pattern: /-?\d{1,2}\.\d{5,},\s*-?\d{1,3}\.\d{5,}/, allow: () => false },
  {
    name: "Claude or npm credential",
    pattern: /(sk-ant-|npm_[A-Za-z0-9]{36}|NPM_TOKEN|ANTHROPIC_API_KEY)/,
    allow: (file) => file === "scripts/scan-repo.mjs",
  },
];

const failures = [];
for (const file of files) {
  if (/\.(?:png|jpg|jpeg|gif|ico|woff2?|tgz)$/i.test(file)) continue;
  const body = readFileSync(file, "utf8");
  for (const check of checks) {
    if (check.allow(file)) continue;
    const match = check.pattern.exec(body);
    if (match) failures.push(`${check.name} in ${file}: ${match[0].slice(0, 40)}`);
  }
}
if (failures.length) {
  process.stderr.write(`${failures.map((failure) => `- ${failure}`).join("\n")}\n`);
  process.exit(1);
}
process.stdout.write(`Repository scan clean (${files.length} tracked files).\n`);
