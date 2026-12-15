/**
 * Static contract guards that unit tests cannot express through pure modules.
 *
 * These are deterministic source-tree checks for ADR-001 (data access
 * containment), ADR-002 (theme literal placement and no preset in UI code),
 * ADR-003 (audit naming, UI never hashing, action enum parity) and the test
 * harness rails (no focused/skipped tests). They fail with the file path and
 * line so the fix is obvious.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

function toPosix(path: string): string {
  return path.split(sep).join("/");
}

function repoFile(...parts: string[]): string {
  return join(ROOT, ...parts);
}

function readRepoFile(...parts: string[]): string {
  return readFileSync(repoFile(...parts), "utf8");
}

function repoRootFile(...parts: string[]): string {
  return join(REPO_ROOT, ...parts);
}

function readRepoRootFile(...parts: string[]): string {
  return readFileSync(repoRootFile(...parts), "utf8");
}

const IGNORED_DIRECTORIES = new Set([
  ".git",
  ".next",
  "node_modules",
  "coverage",
  "playwright-report",
  "test-results",
  ".vercel",
]);

function walkFiles(startDir: string, extensions: string[]): string[] {
  const results: string[] = [];
  const allowed = new Set(extensions);

  function visit(directory: string) {
    if (!existsSync(directory)) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name)) continue;
        visit(join(directory, entry.name));
      } else if (entry.isFile()) {
        const extension = entry.name.slice(entry.name.lastIndexOf("."));
        if (allowed.has(extension)) results.push(join(directory, entry.name));
      }
    }
  }

  visit(startDir);
  return results.sort();
}

function lineOf(content: string, index: number): number {
  return content.slice(0, index).split("\n").length;
}

function offenders(
  files: string[],
  check: (file: string, content: string) => string[],
  base: string = ROOT,
): string[] {
  const found: string[] = [];
  for (const file of files) {
    const content = readFileSync(file, "utf8");
    for (const item of check(file, content)) {
      found.push(`${toPosix(relative(base, file))}: ${item}`);
    }
  }
  return found;
}

// ---------------------------------------------------------------------------
// ADR-001: data-access containment
// ---------------------------------------------------------------------------

interface ImportSpecifier {
  specifier: string;
  typeOnly: boolean;
  line: number;
}

function moduleSpecifiers(content: string): ImportSpecifier[] {
  const matches: ImportSpecifier[] = [];
  const pattern =
    /(?:^|[;\n])\s*(import|export)\s+([\s\S]*?)\s+from\s*["']([^"']+)["']|(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(content)) !== null) {
    const isStatic = match[3] !== undefined;
    const specifier = isStatic ? match[3]! : match[4]!;
    const clause = match[2] ?? "";
    const typeOnly = isStatic && /^type\b/.test(clause.trim());
    matches.push({
      specifier,
      typeOnly,
      line: lineOf(content, match.index),
    });
  }
  return matches;
}

describe("ADR-001 containment: request path never reaches privileged data layers", () => {
  const srcFiles = walkFiles(repoFile("src"), [".ts", ".tsx"]);
  // ADR-001 decision 2-3 allows `src/db/schema.ts` (tooling) to import
  // drizzle-orm. Containment is a property of the request path, which is
  // src/app, src/components and src/lib; those must never reach the db layer.
  const requestPathFiles = srcFiles.filter((file) => {
    const relativePath = toPosix(relative(repoFile("src"), file));
    return (
      relativePath.startsWith("app/") ||
      relativePath.startsWith("components/") ||
      relativePath.startsWith("lib/")
    );
  });
  const forbiddenPackages = ["@/db", "drizzle-orm"];

  it("imports neither @/db, drizzle-orm nor src/db at runtime from request-path src folders (type-only imports excluded)", () => {
    const found = offenders(requestPathFiles, (_file, content) =>
      moduleSpecifiers(content)
        .filter((entry) => !entry.typeOnly)
        .filter(
          (entry) =>
            forbiddenPackages.some(
              (forbidden) =>
                entry.specifier === forbidden || entry.specifier.startsWith(`${forbidden}/`),
            ) ||
            entry.specifier.includes("src/db") ||
            entry.specifier.includes("drizzle"),
        )
        .map((entry) => `line ${entry.line}: forbidden runtime import "${entry.specifier}"`),
    );

    expect(found, "request-path code must use the request-scoped Supabase client").toEqual([]);
  });

  it("has no runtime imports of a /db module from request-path src folders", () => {
    const found = offenders(requestPathFiles, (_file, content) =>
      moduleSpecifiers(content)
        .filter((entry) => !entry.typeOnly && entry.specifier.includes("/db"))
        .map((entry) => `line ${entry.line}: "${entry.specifier}"`),
    );
    expect(found).toEqual([]);
  });

  it("never references a service-role key or service_role in src/**", () => {
    const found = offenders(srcFiles, (_file, content) => {
      const hits: string[] = [];
      const pattern = /SUPABASE_SERVICE_ROLE_KEY|service_role/gi;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(content)) !== null) {
        hits.push(`line ${lineOf(content, match.index)}: ${match[0]}`);
      }
      return hits;
    });
    expect(found, "workloads needing service_role belong in scripts/**, not src/**").toEqual([]);
  });

  it("keeps next/headers out of the client-importable theme-mode module", () => {
    const themeMode = readRepoFile("src", "lib", "ui", "theme-mode.ts");
    const themeServer = readRepoFile("src", "lib", "ui", "theme-server.ts");

    expect(themeMode).not.toContain("next/headers");
    expect(themeServer).toContain("next/headers");
  });
});

// ---------------------------------------------------------------------------
// ADR-002: theme containment
// ---------------------------------------------------------------------------

describe("ADR-002 theme rules", () => {
  const sourceFiles = walkFiles(repoFile("src"), [".ts", ".tsx", ".css"]);
  const themeFile = repoFile("src", "lib", "theme.ts");

  it("has no hex colour literal outside src/lib/theme.ts", () => {
    const hexPattern = /#[0-9a-fA-F]{3,8}\b/g;
    const found = offenders(sourceFiles, (_file, content) => {
      const hits: string[] = [];
      let match: RegExpExecArray | null;
      while ((match = hexPattern.exec(content)) !== null) {
        hits.push(`line ${lineOf(content, match.index)}: ${match[0]}`);
      }
      return hits;
    })
      .filter((entry) => !entry.startsWith("src/lib/theme.ts:"))

    expect(themeFile).toBeTruthy();
    expect(found, "components consume CSS variables; only theme.ts may carry hex values").toEqual([]);
  });

  it("does not reference DEMO_PRESETS or a sovereign preset object from app or component code", () => {
    const uiFiles = [
      ...walkFiles(repoFile("src", "app"), [".ts", ".tsx"]),
      ...walkFiles(repoFile("src", "components"), [".ts", ".tsx"]),
    ];
    const found = offenders(uiFiles, (_file, content) => {
      const hits: string[] = [];
      if (/DEMO_PRESETS/.test(content)) hits.push("references DEMO_PRESETS");
      if (/presets?\.sovereign|sovereignPreset|["']sovereign["']/i.test(content)) {
        hits.push("references the sovereign preset object");
      }
      return hits;
    });
    expect(found).toEqual([]);
  });

  it("keeps the root layout emitting light, dark and print light token blocks", () => {
    const layout = readRepoFile("src", "app", "layout.tsx");

    expect(layout).toContain('data-theme="light"');
    expect(layout).toContain('data-theme="dark"');
    expect(layout).toContain("@media print");
    expect(layout).toContain("toCssBlock");
    expect(layout).toContain("readThemeMode");
  });

  it("keeps the theme toggle free of router refresh or reload paths and wires rollback on failure", () => {
    const toggleSource = readRepoFile("src", "components", "features", "theme-toggle.tsx");
    const toggleCode = toggleSource
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "")
      .replace(/\s*\/\/.*$/gm, "");

    expect(toggleCode).not.toMatch(/router\.refresh|useRouter\(|location\.reload|window\.location/);
    expect(toggleCode).toContain("document.documentElement.dataset.theme");
    expect(toggleCode).toContain("await setThemeMode(next)");
    expect(toggleCode).toContain("setMode(previous)");
    expect(toggleSource).toContain("will not persist after a reload");
  });
});

// ---------------------------------------------------------------------------
// ADR-003: audit naming and integrity
// ---------------------------------------------------------------------------

describe("ADR-003 audit naming and integrity", () => {
  const textExtensions = [".ts", ".tsx", ".js", ".mjs", ".cjs", ".json", ".md", ".css", ".sql", ".toml", ".yml", ".yaml", ".txt"];

  it("never uses the superseded audit module name or standalone token anywhere outside ADR-003", () => {
    const phrase = new RegExp(["immutable", "ledger"].join("[\\s-]+"), "i");
    const standalone = new RegExp(
      "\\b" + String.fromCharCode(73) + String.fromCharCode(76) + "\\b",
    );
    const adr = toPosix(relative(REPO_ROOT, repoRootFile("docs", "architecture-decisions.md")));
    const files = walkFiles(REPO_ROOT, textExtensions).filter((file) => {
      if (toPosix(relative(REPO_ROOT, file)) === adr) return false;
      return statSync(file).size < 2_000_000;
    });

    const found = offenders(
      files,
      (_file, content) => {
        const hits: string[] = [];
        let match: RegExpExecArray | null;
        while ((match = phrase.exec(content)) !== null) {
          hits.push(`line ${lineOf(content, match.index)}: superseded audit name`);
        }
        phrase.lastIndex = 0;
        while ((match = standalone.exec(content)) !== null) {
          hits.push(`line ${lineOf(content, match.index)}: standalone token`);
        }
        standalone.lastIndex = 0;
        return hits;
      },
      REPO_ROOT,
    );

    expect(found, "the module is named Tamper-Evident Audit Log (ADR-003)").toEqual([]);
  });

  it("keeps the audit UI free of any JavaScript hashing implementation", () => {
    const auditLog = readRepoFile("src", "components", "features", "audit-log.tsx");

    expect(auditLog).toContain("hashesMatch");
    expect(auditLog).toContain("never recomputes a hash");
    expect(auditLog).not.toMatch(/createHash|crypto\.subtle|node:crypto|sha256|sha-256|hmac/i);
  });

  it("keeps the audit action enum byte-identical to the migration seed", () => {
    const viewTypes = readRepoFile("src", "lib", "ui", "view-types.ts");
    const unionMatch = /export type AuditAction\s*=([\s\S]*?);/.exec(viewTypes);
    expect(unionMatch, "AuditAction union must exist in view-types.ts").not.toBeNull();
    const uiActions = [...unionMatch![1]!.matchAll(/"([a-z_.]+)"/g)].map((match) => match[1]!);

    const migrationDirectory = repoRootFile("supabase", "migrations");
    const migrationFiles = readdirSync(migrationDirectory)
      .filter((file) => file.endsWith(".sql"))
      .sort();
    const dbActions: string[] = [];
    for (const migrationFile of migrationFiles) {
      const migration = readRepoRootFile("supabase", "migrations", migrationFile);
      for (const insertMatch of migration.matchAll(
        /insert into public\.audit_action_types[\s\S]*?;/gi,
      )) {
        dbActions.push(
          ...[...insertMatch[0].matchAll(/\('([a-z_.]+)'\s*,\s*'(?:[^']|'')*'\)/g)].map(
            (match) => match[1]!,
          ),
        );
      }
    }

    expect(dbActions, "audit_action_types seed insert must exist").not.toHaveLength(0);
    expect(uiActions).toHaveLength(20);
    expect(uiActions).toHaveLength(dbActions.length);
    expect([...uiActions].sort()).toEqual([...dbActions].sort());
  });
});

// ---------------------------------------------------------------------------
// Test harness rails
// ---------------------------------------------------------------------------

describe("test harness rails", () => {
  it("contains no focused, skipped or todo tests in owned spec files", () => {
    const specFiles = [
      ...walkFiles(repoFile("src"), [".ts", ".tsx"]),
      ...walkFiles(repoFile("tests"), [".ts", ".tsx"]),
      ...walkFiles(repoFile("e2e"), [".ts", ".tsx"]),
    ].filter((file) => /\.(?:test|spec|coverage)\.tsx?$/.test(file));

    const rails = new RegExp("\\.(?:only|skip|todo|fixme)\\b");
    const found = offenders(specFiles, (_file, content) => {
      const hits: string[] = [];
      let match: RegExpExecArray | null;
      while ((match = rails.exec(content)) !== null) {
        hits.push(`line ${lineOf(content, match.index)}: ${match[0]}`);
      }
      rails.lastIndex = 0;
      return hits;
    });

    expect(specFiles.length).toBeGreaterThan(7);
    expect(found, "no focused, skipped or todo tests are permitted").toEqual([]);
  });

  it("pins the package scripts and lint flags to the contract toolchain", () => {
    const pkg = JSON.parse(readRepoFile("package.json")) as {
      scripts: Record<string, string>;
      devDependencies: Record<string, string>;
      dependencies: Record<string, string>;
    };
    const rootPkg = JSON.parse(readRepoRootFile("package.json")) as {
      scripts: Record<string, string>;
    };

    expect(pkg.scripts.lint).toBe("oxlint --nextjs-plugin --deny-warnings .");
    expect(pkg.scripts.typecheck).toBe("tsc --noEmit");
    expect(pkg.scripts.test).toBe("vitest run");
    expect(pkg.scripts["test:e2e"]).toBe("playwright test");
    expect(rootPkg.scripts["test:db"]).toBe("supabase test db");
    expect(pkg.devDependencies).not.toHaveProperty("typescript-eslint");
    expect(pkg.devDependencies).not.toHaveProperty("eslint");
    expect(pkg.devDependencies).not.toHaveProperty("eslint-config-next");
    expect(Object.keys(pkg.devDependencies)).not.toContain("@vitest/coverage-v8");
  });

  it("configures Playwright to forbid focused tests and capture failure artefacts", () => {
    const config = readRepoFile("playwright.config.ts");

    expect(config).toContain("forbidOnly: true");
    expect(config).toContain("only-on-failure");
    expect(config).toContain("retain-on-failure");
    expect(config).toContain("testDir");
  });

  it("configures Vitest to discover both src and tests suites without excluding them", () => {
    const config = readRepoFile("vitest.config.ts");

    expect(config).toContain("src/**/*.test.ts");
    expect(config).toContain("tests/**/*.test.ts");
    expect(config).not.toContain("testPathIgnorePatterns");
  });
});
