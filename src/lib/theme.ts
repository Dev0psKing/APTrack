/**
 * Theme resolution for APTrack.
 *
 * Implements ADR-002 (docs/architecture-decisions.md). This module is the only
 * place in the repository permitted to contain a hex colour literal, apart from
 * the seeded `institutions` rows. Components consume CSS variables only.
 *
 * Everything here is pure and DOM-free so it can be unit-tested with fixed
 * vectors. `resolveTheme` and `contrastRatio` are the contract surface.
 */

export type ThemeMode = "light" | "dark";

/** Shape of `institutions.brand` (ADR-002 decision 2). */
export interface BrandConfig {
  primary: string;
  preset: string | null;
}

/** Resolved token set. Keys map to the CSS custom properties in ADR-002. */
export interface ThemeTokens {
  bg: string;
  surface: string;
  surfaceRaised: string;
  text: string;
  textMuted: string;
  border: string;
  accent: string;
  accentText: string;
  focusRing: string;
  sidebarBg: string;
  sidebarText: string;
  success: string;
  warning: string;
  danger: string;
  chart1: string;
  chart2: string;
  chart3: string;
  chart4: string;
  chart5: string;
  chart6: string;
}

export type ThemeWarning = "THEME_CONTRAST_UNREACHABLE";

export interface ResolvedTheme {
  tokens: ThemeTokens;
  warnings: ThemeWarning[];
}

// ---------------------------------------------------------------------------
// Hex parsing and serialisation
// ---------------------------------------------------------------------------

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const HEX_PATTERN = /^#?([0-9a-f]{6})$/i;

export function parseHex(value: string): Rgb {
  const match = HEX_PATTERN.exec(value.trim());
  if (!match) {
    throw new Error(`Expected a 6-digit hex colour, received: ${value}`);
  }
  const int = Number.parseInt(match[1]!, 16);
  return {
    r: ((int >> 16) & 0xff) / 255,
    g: ((int >> 8) & 0xff) / 255,
    b: (int & 0xff) / 255,
  };
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

export function toHex(rgb: Rgb): string {
  const channel = (value: number): string =>
    Math.round(clamp01(value) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(rgb.r)}${channel(rgb.g)}${channel(rgb.b)}`.toUpperCase();
}

// ---------------------------------------------------------------------------
// sRGB <-> OKLab / OKLCH
// ---------------------------------------------------------------------------

function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value: number): number {
  return value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
}

export interface Oklch {
  l: number;
  c: number;
  h: number;
}

export interface Oklab {
  l: number;
  a: number;
  b: number;
}

function rgbToLinear(rgb: Rgb): Rgb {
  return {
    r: srgbToLinear(rgb.r),
    g: srgbToLinear(rgb.g),
    b: srgbToLinear(rgb.b),
  };
}

export function rgbToOklch(rgb: Rgb): Oklch {
  const linear = rgbToLinear(rgb);
  const l = 0.4122214708 * linear.r + 0.5363325363 * linear.g + 0.0514459929 * linear.b;
  const m = 0.2119034982 * linear.r + 0.6806995451 * linear.g + 0.1073969566 * linear.b;
  const s = 0.0883024619 * linear.r + 0.2817188376 * linear.g + 0.6299787005 * linear.b;

  const lRoot = Math.cbrt(l);
  const mRoot = Math.cbrt(m);
  const sRoot = Math.cbrt(s);

  const lab: Oklab = {
    l: 0.2104542553 * lRoot + 0.793617785 * mRoot - 0.0040720468 * sRoot,
    a: 1.9779984951 * lRoot - 2.428592205 * mRoot + 0.4505937099 * sRoot,
    b: 0.0259040371 * lRoot + 0.7827717662 * mRoot - 0.808675766 * sRoot,
  };

  const c = Math.sqrt(lab.a * lab.a + lab.b * lab.b);
  const h = c === 0 ? 0 : ((Math.atan2(lab.b, lab.a) * 180) / Math.PI + 360) % 360;

  return { l: lab.l, c, h };
}

/** Returns linear sRGB, which may fall outside [0, 1] (out of gamut). */
function oklchToLinear({ l, c, h }: Oklch): Rgb {
  const hRad = (h * Math.PI) / 180;
  const a = c * Math.cos(hRad);
  const b = c * Math.sin(hRad);

  const lRoot = l + 0.3963377774 * a + 0.2158037573 * b;
  const mRoot = l - 0.1055613458 * a - 0.0638541728 * b;
  const sRoot = l - 0.0894841775 * a - 1.291485548 * b;

  const lCube = lRoot ** 3;
  const mCube = mRoot ** 3;
  const sCube = sRoot ** 3;

  return {
    r: 4.0767416621 * lCube - 3.3077115913 * mCube + 0.2309699292 * sCube,
    g: -1.2684380046 * lCube + 2.6097574011 * mCube - 0.3413193965 * sCube,
    b: -0.0041960863 * lCube - 0.7034186147 * mCube + 1.707614701 * sCube,
  };
}

const GAMUT_EPSILON = 0.0001;

function isInGamut(linear: Rgb): boolean {
  return [linear.r, linear.g, linear.b].every(
    (channel) => channel >= -GAMUT_EPSILON && channel <= 1 + GAMUT_EPSILON,
  );
}

/**
 * Convert OKLCH to a hex string, reducing chroma until the colour is inside the
 * sRGB gamut (ADR-002 clamp algorithm, step 2).
 */
export function oklchToHex(value: Oklch): string {
  let { c } = value;
  for (let attempt = 0; attempt <= 24; attempt += 1) {
    const linear = oklchToLinear({ ...value, c });
    if (isInGamut(linear)) {
      return toHex({
        r: linearToSrgb(clamp01(linear.r)),
        g: linearToSrgb(clamp01(linear.g)),
        b: linearToSrgb(clamp01(linear.b)),
      });
    }
    c *= 0.92;
  }
  const fallback = oklchToLinear({ ...value, c: 0 });
  return toHex({
    r: linearToSrgb(clamp01(fallback.r)),
    g: linearToSrgb(clamp01(fallback.g)),
    b: linearToSrgb(clamp01(fallback.b)),
  });
}

// ---------------------------------------------------------------------------
// WCAG 2.2 contrast
// ---------------------------------------------------------------------------

const round4 = (value: number): number => Number(value.toFixed(4));

export function relativeLuminance(rgb: Rgb): number {
  const linear = rgbToLinear(rgb);
  return round4(
    0.2126 * round4(linear.r) + 0.7152 * round4(linear.g) + 0.0722 * round4(linear.b),
  );
}

/** WCAG 2.2 contrast ratio. Symmetric, range 1..21. */
export function contrastRatio(a: string, b: string): number {
  const lumA = relativeLuminance(parseHex(a));
  const lumB = relativeLuminance(parseHex(b));
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return round4((lighter + 0.05) / (darker + 0.05));
}

// ---------------------------------------------------------------------------
// Contrast clamping (ADR-002 clamp algorithm)
// ---------------------------------------------------------------------------

interface ClampResult {
  hex: string;
  reached: boolean;
}

/**
 * Move an OKLCH colour along lightness only, preserving hue, until it meets
 * `target` contrast against `background`. Darkens on light backgrounds and
 * lightens on dark backgrounds (step 4).
 */
export function clampForContrast(
  colour: Oklch,
  background: string,
  target: number,
): ClampResult {
  if (contrastRatio(oklchToHex(colour), background) >= target) {
    return { hex: oklchToHex(colour), reached: true };
  }

  const backgroundIsLight = relativeLuminance(parseHex(background)) > 0.179;
  const end = backgroundIsLight ? 0 : 1;
  let near = 0; // the original colour, no movement
  let far = 1; // maximum movement toward the endpoint

  for (let iteration = 0; iteration < 16; iteration += 1) {
    const mid = (near + far) / 2;
    const lightness = colour.l + (end - colour.l) * mid;
    const candidate = oklchToHex({ ...colour, l: clamp01(lightness) });
    if (contrastRatio(candidate, background) >= target) {
      far = mid;
    } else {
      near = mid;
    }
  }

  const hex = oklchToHex({ ...colour, l: colour.l + (end - colour.l) * far });
  return { hex, reached: contrastRatio(hex, background) >= target };
}

// ---------------------------------------------------------------------------
// Primitives and presets
// ---------------------------------------------------------------------------

/**
 * Primitives name a value and are never used by components. Only the semantic
 * tokens below may be consumed. (See ui-skills `better-colors`.)
 */
const PRIMITIVES = {
  white: "#FFFFFF",
  paper: "#FAF9F6",
  paperRaised: "#FFFFFF",
  ink: "#1A1917",
  inkMuted: "#56524B",
  borderLight: "#C9C4BA",
  night: "#141413",
  nightRaised: "#1D1D1B",
  nightSurface: "#242422",
  nightText: "#F4F2ED",
  nightMuted: "#A9A49B",
  borderDark: "#3A3936",
  green: "#0F5132",
  amber: "#8A5A00",
  red: "#9B1C1C",
  greenDark: "#4ADE80",
  amberDark: "#FBBF24",
  redDark: "#F87171",
} as const;

/**
 * ADR-002 decision 3: "Sovereign" is a demo preset only, used by the seed
 * script for the second tenant. No UI code references these keys.
 */
export const DEMO_PRESETS: Record<string, string> = {
  sovereign: "#0F4C3A",
};

/**
 * Used when no institution branding is available yet. Neutral rather than
 * branded, so the scaffold cannot be mistaken for a tenant theme.
 */
export const DEFAULT_BRAND: BrandConfig = {
  primary: "#3B3A36",
  preset: null,
};

export function resolveBrandPrimary(brand: BrandConfig): string {
  if (brand.preset !== null) {
    const preset = DEMO_PRESETS[brand.preset];
    if (preset === undefined) {
      throw new Error(`Unknown theme preset: ${brand.preset}`);
    }
    return preset;
  }
  return brand.primary;
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

const MIN_TEXT = 4.5;
const MIN_FOCUS = 3;
const MIN_BORDER = 1.5;

function buildChartRamp(accent: Oklch, mode: ThemeMode): string[] {
  const baseLightness = mode === "light" ? 0.62 : 0.72;
  const hueOffsets = [0, 52, 104, 156, 208, 260];
  return hueOffsets.map((offset) =>
    oklchToHex({
      l: baseLightness,
      c: mode === "light" ? 0.12 : 0.1,
      h: (accent.h + offset) % 360,
    }),
  );
}

export function resolveThemeWithDiagnostics(
  brand: BrandConfig,
  mode: ThemeMode,
): ResolvedTheme {
  const warnings: ThemeWarning[] = [];
  const primary = parseHex(resolveBrandPrimary(brand));
  const accentSeed = rgbToOklch(primary);

  const isLight = mode === "light";
  const bg = isLight ? PRIMITIVES.paper : PRIMITIVES.night;
  const surface = isLight ? PRIMITIVES.paperRaised : PRIMITIVES.nightRaised;
  const surfaceRaised = isLight ? PRIMITIVES.white : PRIMITIVES.nightSurface;
  const text = isLight ? PRIMITIVES.ink : PRIMITIVES.nightText;
  const textMuted = isLight ? PRIMITIVES.inkMuted : PRIMITIVES.nightMuted;

  // Accent: hold the tenant hue, move lightness only.
  const accentClamped = clampForContrast(accentSeed, bg, MIN_TEXT);
  if (!accentClamped.reached) warnings.push("THEME_CONTRAST_UNREACHABLE");
  const accent = accentClamped.hex;

  // Text sitting on the accent fill.
  const accentLuminance = relativeLuminance(parseHex(accent));
  const accentTextSeed = rgbToOklch(
    parseHex(accentLuminance > 0.179 ? PRIMITIVES.ink : PRIMITIVES.white),
  );
  const accentTextClamped = clampForContrast(accentTextSeed, accent, MIN_TEXT);
  if (!accentTextClamped.reached) warnings.push("THEME_CONTRAST_UNREACHABLE");

  // Focus ring must clear both bg and surface.
  let focusRing = accent;
  for (const background of [bg, surface]) {
    const clamped = clampForContrast(rgbToOklch(parseHex(focusRing)), background, MIN_FOCUS);
    if (!clamped.reached) warnings.push("THEME_CONTRAST_UNREACHABLE");
    focusRing = clamped.hex;
  }
  // Borders only need the legibility floor against the surface they sit on.
  const borderSeed = rgbToOklch(parseHex(isLight ? PRIMITIVES.borderLight : PRIMITIVES.borderDark));
  const borderClamped = clampForContrast(borderSeed, surface, MIN_BORDER);
  if (!borderClamped.reached) warnings.push("THEME_CONTRAST_UNREACHABLE");

  const chart = buildChartRamp(accentSeed, mode);

  const tokens: ThemeTokens = {
    bg,
    surface,
    surfaceRaised,
    text,
    textMuted,
    border: borderClamped.hex,
    accent,
    accentText: accentTextClamped.hex,
    focusRing,
    sidebarBg: accent,
    sidebarText: accentTextClamped.hex,
    success: isLight ? PRIMITIVES.green : PRIMITIVES.greenDark,
    warning: isLight ? PRIMITIVES.amber : PRIMITIVES.amberDark,
    danger: isLight ? PRIMITIVES.red : PRIMITIVES.redDark,
    chart1: chart[0]!,
    chart2: chart[1]!,
    chart3: chart[2]!,
    chart4: chart[3]!,
    chart5: chart[4]!,
    chart6: chart[5]!,
  };

  return { tokens, warnings };
}

/** Contract surface from ADR-002. Pure, deterministic, DOM-free. */
export function resolveTheme(brand: BrandConfig, mode: ThemeMode): ThemeTokens {
  const { tokens, warnings } = resolveThemeWithDiagnostics(brand, mode);
  for (const warning of warnings) {
    console.warn(warning, { mode, brand });
  }
  return tokens;
}

// ---------------------------------------------------------------------------
// CSS custom property emission
// ---------------------------------------------------------------------------

const TOKEN_TO_CSS_VARIABLE: Record<keyof ThemeTokens, string> = {
  bg: "--bg",
  surface: "--surface",
  surfaceRaised: "--surface-raised",
  text: "--text",
  textMuted: "--text-muted",
  border: "--border",
  accent: "--accent",
  accentText: "--accent-text",
  focusRing: "--focus-ring",
  sidebarBg: "--sidebar-bg",
  sidebarText: "--sidebar-text",
  success: "--success",
  warning: "--warning",
  danger: "--danger",
  chart1: "--chart-1",
  chart2: "--chart-2",
  chart3: "--chart-3",
  chart4: "--chart-4",
  chart5: "--chart-5",
  chart6: "--chart-6",
};

export function toCssVariables(tokens: ThemeTokens): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, cssVariable] of Object.entries(TOKEN_TO_CSS_VARIABLE)) {
    result[cssVariable] = tokens[key as keyof ThemeTokens];
  }
  return result;
}

/** Renders the `:root[data-theme=...]` block consumed by the root layout. */
export function toCssBlock(tokens: ThemeTokens): string {
  return Object.entries(toCssVariables(tokens))
    .map(([name, value]) => `${name}:${value};`)
    .join("");
}
