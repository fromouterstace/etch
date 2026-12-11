import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(process.cwd(), "..");
const IGNORE_DIRS = new Set(["node_modules", "dist", ".git", "attached_assets"]);

const SECRET_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "Live Stripe secret key", regex: /\bsk_live_[A-Za-z0-9]{16,}\b/ },
  { label: "Square access token", regex: /\bEAAAl[A-Za-z0-9_-]{24,}\b/ },
  { label: "Anthropic API key", regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/ },
];

const TEST_FOCUS_PATTERN = /\b(it|describe|test)\.(only|skip)\s*\(/;

function walk(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (IGNORE_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full, files);
    } else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) {
      files.push(full);
    }
  }
  return files;
}

const failures: string[] = [];
const sourceFiles = [
  ...walk(join(ROOT, "artifacts")),
  ...walk(join(ROOT, "lib")),
  ...walk(join(ROOT, "scripts")),
];

let testFileCount = 0;

for (const file of sourceFiles) {
  const rel = file.slice(ROOT.length + 1);
  const content = readFileSync(file, "utf8");

  for (const { label, regex } of SECRET_PATTERNS) {
    if (regex.test(content)) {
      failures.push(`Secret hygiene violation (${label}) in ${rel}`);
    }
  }

  if (/\.test\.(ts|tsx)$/.test(rel)) {
    testFileCount += 1;
    if (TEST_FOCUS_PATTERN.test(content)) {
      failures.push(`Skipped or focused test (.only/.skip) found in ${rel}`);
    }
  }
}

if (testFileCount === 0) {
  failures.push("No *.test.ts files discovered across workspace");
}

if (failures.length > 0) {
  for (const f of failures) console.error(`FAIL  ${f}`);
  process.exit(1);
}

console.log(
  `PASS  Canon & hygiene check — ${sourceFiles.length} source files scanned, ${testFileCount} test files verified (0 focused/skipped tests, 0 leaked secrets)`,
);
