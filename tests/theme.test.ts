/**
 * ADR-002 theme contract tests.
 *
 * docs/architecture-decisions.md requires that every contrast pair in the
 * "Contrast targets" table meets its target for both seeded tenants in both
 * modes, and that the clamp algorithm and CSS variable emission are pure and
 * deterministic. No DOM is touched: these are fixed vectors over
 * `src/lib/theme.ts`.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_BRAND,
  DEMO_PRESETS,
  clampForContrast,
  contrastRatio,
  oklchToHex,
  parseHex,
  relativeLuminance,
  resolveBrandPrimary,
  resolveTheme,
  resolveThemeWithDiagnostics,
  rgbToOklch,
  toCssBlock,
  toCssVariables,
  toHex,
  type BrandConfig,
  type ThemeMode,
  type ThemeTokens,
  type ThemeWarning,
} from "@/lib/theme";

const TENANTS: { name: string; brand: BrandConfig }[] = [
  { name: "Tenant A (default neutral brand)", brand: DEFAULT_BRAND },
  {
    name: "Tenant B (Sovereign demo preset)",
    brand: { primary: "#3B3A36", preset: "sovereign" },
  },
];

const MODES: ThemeMode[] = ["light", "dark"];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("seeded tenant themes meet every ADR-002 contrast target", () => {
  for (const tenant of TENANTS) {
    for (const mode of MODES) {
      it(`${tenant.name}, ${mode} mode: text, muted text, accent text and sidebar text reach 4.5:1`, () => {
        const resolved = resolveThemeWithDiagnostics(tenant.brand, mode);
        const { tokens } = resolved;

        expect(resolved.warnings).toEqual([]);
        expect(contrastRatio(tokens.text, tokens.bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(tokens.textMuted, tokens.bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(tokens.accentText, tokens.accent)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(tokens.sidebarText, tokens.sidebarBg)).toBeGreaterThanOrEqual(4.5);
        expect(tokens.sidebarBg).toBe(tokens.accent);
        expect(tokens.sidebarText).toBe(tokens.accentText);
      });

      it(`${tenant.name}, ${mode} mode: focus ring reaches 3:1 against bg and surface; border reaches 1.5:1`, () => {
        const { tokens } = resolveThemeWithDiagnostics(tenant.brand, mode);

        expect(contrastRatio(tokens.focusRing, tokens.bg)).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(tokens.focusRing, tokens.surface)).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(tokens.border, tokens.surface)).toBeGreaterThanOrEqual(1.5);
      });

      it(`${tenant.name}, ${mode} mode: resolves all tokens as uppercase hex deterministically with no warning`, () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

        const first = resolveTheme(tenant.brand, mode);
        const second = resolveTheme(tenant.brand, mode);

        expect(first).toEqual(second);
        expect(Object.keys(first)).toHaveLength(20);
        for (const [name, value] of Object.entries(first)) {
          expect(value, name).toMatch(/^#[0-9A-F]{6}$/);
        }
        expect(warn).not.toHaveBeenCalled();
      });
    }
  }

  it("defaults light mode to the paper palette and dark mode to the night palette", () => {
    const light = resolveTheme(DEFAULT_BRAND, "light");
    const dark = resolveTheme(DEFAULT_BRAND, "dark");

    expect(light).toMatchObject({
      bg: "#FAF9F6",
      surface: "#FFFFFF",
      surfaceRaised: "#FFFFFF",
      text: "#1A1917",
      textMuted: "#56524B",
    });
    expect(dark).toMatchObject({
      bg: "#141413",
      surface: "#1D1D1B",
      surfaceRaised: "#242422",
      text: "#F4F2ED",
      textMuted: "#A9A49B",
    });
    expect(light.bg).not.toBe(dark.bg);
  });

  it("resolves the Sovereign demo preset to its fixed primary and treats it like a tenant colour", () => {
    expect(DEMO_PRESETS.sovereign).toBe("#0F4C3A");
    expect(resolveBrandPrimary({ primary: "#000000", preset: "sovereign" })).toBe("#0F4C3A");
    expect(resolveBrandPrimary({ primary: "#3B3A36", preset: null })).toBe("#3B3A36");

    const viaPreset = resolveTheme({ primary: "#000000", preset: "sovereign" }, "light");
    const viaExplicitPrimary = resolveTheme({ primary: "#0F4C3A", preset: null }, "light");
    expect(viaPreset).toEqual(viaExplicitPrimary);
  });

  it("throws a named error for an unknown preset rather than falling back to another brand", () => {
    expect(() => resolveBrandPrimary({ primary: "#3B3A36", preset: "unknown-preset" })).toThrow(
      /Unknown theme preset: unknown-preset/,
    );
    expect(() => resolveTheme({ primary: "#3B3A36", preset: "nope" }, "light")).toThrow(
      /Unknown theme preset/,
    );
  });
});

describe("hex parsing and sRGB/OKLCH conversion primitives", () => {
  it("parses 6-digit hex with or without a leading hash and trims whitespace", () => {
    expect(parseHex(" #3B3A36 ")).toEqual(parseHex("#3b3a36"));
    expect(parseHex("FFFFFF")).toEqual({ r: 1, g: 1, b: 1 });
    expect(parseHex("#000000")).toEqual({ r: 0, g: 0, b: 0 });
    expect(parseHex("#0F4C3A").r).toBeCloseTo(15 / 255, 10);
    expect(parseHex("#0F4C3A").g).toBeCloseTo(76 / 255, 10);
    expect(parseHex("#0F4C3A").b).toBeCloseTo(58 / 255, 10);
  });

  it("rejects malformed hex with a message naming the offending value", () => {
    for (const bad of ["#fff", "red", "#12345", "#1234567", ""]) {
      expect(() => parseHex(bad)).toThrow(/Expected a 6-digit hex colour/);
    }
  });

  it("serialises uppercase hex and clamps out-of-range channels", () => {
    expect(toHex({ r: 0, g: 0, b: 0 })).toBe("#000000");
    expect(toHex({ r: 1, g: 1, b: 1 })).toBe("#FFFFFF");
    expect(toHex({ r: 1.4, g: -0.2, b: 0.5 })).toBe("#FF0080");
    expect(toHex(parseHex("#0f4c3a"))).toBe("#0F4C3A");
  });

  it("converts pure black to OKLCH with zero chroma and round-trips black and white", () => {
    expect(rgbToOklch({ r: 0, g: 0, b: 0 })).toMatchObject({ l: 0, c: 0, h: 0 });
    expect(oklchToHex({ l: 0, c: 0, h: 0 })).toBe("#000000");
    expect(oklchToHex({ l: 1, c: 0, h: 0 })).toBe("#FFFFFF");
  });

  it("reduces chroma until an out-of-gamut OKLCH colour becomes a valid uppercase hex", () => {
    const mapped = oklchToHex({ l: 0.7, c: 0.4, h: 140 });

    expect(mapped).toMatch(/^#[0-9A-F]{6}$/);
    expect(oklchToHex({ l: 0.7, c: 0.4, h: 140 })).toBe(mapped);
    expect(mapped).not.toBe("#000000");
  });
});

describe("WCAG 2.2 contrast primitives", () => {
  it("computes endpoint luminance and contrast ratios with the rounded formula", () => {
    expect(relativeLuminance({ r: 0, g: 0, b: 0 })).toBe(0);
    expect(relativeLuminance({ r: 1, g: 1, b: 1 })).toBe(1);
    expect(contrastRatio("#FFFFFF", "#000000")).toBe(21);
    expect(contrastRatio("#000000", "#FFFFFF")).toBe(21);
    expect(contrastRatio("#0F4C3A", "#0F4C3A")).toBe(1);
    expect(contrastRatio("#3B3A36", "#FAF9F6")).toBeCloseTo(
      contrastRatio("#FAF9F6", "#3B3A36"),
      10,
    );
  });

  it("moves an accent along lightness to reach the target contrast", () => {
    const seed = rgbToOklch(parseHex("#999999"));

    expect(contrastRatio("#999999", "#FFFFFF")).toBeLessThan(4.5);
    const clamped = clampForContrast(seed, "#FFFFFF", 4.5);

    expect(clamped.reached).toBe(true);
    expect(contrastRatio(clamped.hex, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(clamped.hex).not.toBe("#999999");
  });

  it("returns an already-compliant colour unchanged and flags an unreachable target", () => {
    const black = rgbToOklch(parseHex("#000000"));

    expect(clampForContrast(black, "#FFFFFF", 4.5)).toEqual({
      hex: "#000000",
      reached: true,
    });

    const unreachable = clampForContrast(black, "#FFFFFF", 22);
    expect(unreachable.reached).toBe(false);
    expect(contrastRatio(unreachable.hex, "#FFFFFF")).toBeLessThanOrEqual(21);
  });
});

describe("CSS custom property emission", () => {
  it("maps every token to its contracted CSS variable and renders a root block", () => {
    const tokens: ThemeTokens = resolveTheme(DEFAULT_BRAND, "light");
    const variables = toCssVariables(tokens);

    expect(Object.keys(variables)).toHaveLength(20);
    expect(variables["--bg"]).toBe(tokens.bg);
    expect(variables["--surface-raised"]).toBe(tokens.surfaceRaised);
    expect(variables["--text-muted"]).toBe(tokens.textMuted);
    expect(variables["--accent-text"]).toBe(tokens.accentText);
    expect(variables["--focus-ring"]).toBe(tokens.focusRing);
    expect(variables["--sidebar-bg"]).toBe(tokens.sidebarBg);
    expect(variables["--sidebar-text"]).toBe(tokens.sidebarText);
    expect(variables["--chart-1"]).toBe(tokens.chart1);
    expect(variables["--chart-6"]).toBe(tokens.chart6);

    const block = toCssBlock(tokens);
    expect(block).toMatch(/^--bg:#FAF9F6;/);
    expect(block.endsWith(";")).toBe(true);
    for (const [name, value] of Object.entries(variables)) {
      expect(block).toContain(`${name}:${value};`);
    }
  });

  it("resolves dark tokens with a different accent ramp from light", () => {
    const light = resolveTheme(DEFAULT_BRAND, "light");
    const dark = resolveTheme(DEFAULT_BRAND, "dark");

    expect(light.accent).not.toBe(dark.accent);
    expect(light.chart1).not.toBe(dark.chart1);
    expect(light.success).not.toBe(dark.success);
    expect(light.warning).not.toBe(dark.warning);
    expect(light.danger).not.toBe(dark.danger);
  });

  it("keeps warning typed to the contract's single unreachable code", () => {
    const warnings: ThemeWarning[] = resolveThemeWithDiagnostics(DEFAULT_BRAND, "dark").warnings;
    const warning: ThemeWarning = "THEME_CONTRAST_UNREACHABLE";
    expect(warnings).toEqual([]);
    expect(warning).toBe("THEME_CONTRAST_UNREACHABLE");
  });
});
