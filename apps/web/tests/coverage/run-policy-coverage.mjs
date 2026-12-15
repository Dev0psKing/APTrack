/**
 * Policy evaluator coverage gate.
 *
 * Runs the Node built-in coverage harness against the two deterministic policy
 * modules with 100% line, branch and function thresholds. No coverage provider
 * is installed (the dependency contract is pinned), so Node's native coverage
 * is authoritative for this gate. The scope is deliberately narrow: it proves
 * the policy evaluator only, never the application as a whole.
 *
 * Usage: node tests/coverage/run-policy-coverage.mjs
 * Outputs:
 *   tests/coverage/policy-coverage.lcov        machine-readable LCOV
 *   tests/coverage/policy-coverage.report.txt  captured test + coverage table
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const lcovPath = join(here, "policy-coverage.lcov");
const reportPath = join(here, "policy-coverage.report.txt");
const harness = join(here, "policy-branch-coverage.coverage.ts");

if (existsSync(lcovPath)) rmSync(lcovPath);
mkdirSync(here, { recursive: true });

const args = [
  "--import",
  "tsx",
  "--test",
  "--experimental-test-coverage",
  "--test-coverage-include=src/lib/policy/evaluate.ts",
  "--test-coverage-include=src/lib/policy/internal.ts",
  "--test-coverage-branches=100",
  "--test-coverage-lines=100",
  "--test-coverage-functions=100",
  "--test-reporter=spec",
  "--test-reporter-destination=stdout",
  "--test-reporter=lcov",
  `--test-reporter-destination=${lcovPath}`,
  harness,
];

const result = spawnSync(process.execPath, args, {
  cwd: root,
  encoding: "utf8",
});

if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);

const captured = `${result.stdout ?? ""}${result.stderr ? `\n[stderr]\n${result.stderr}` : ""}`;
writeFileSync(reportPath, captured, "utf8");

if (result.error) {
  console.error(`Coverage run could not start: ${result.error.message}`);
  process.exit(1);
}

console.log(
  `\nPolicy coverage scope is src/lib/policy/evaluate.ts and src/lib/policy/internal.ts only.`,
);
console.log(`LCOV written to ${lcovPath}`);
console.log(`Report written to ${reportPath}`);
process.exit(result.status ?? 1);
