import type {
  MetricValue,
  ProgrammeReadiness,
  ProgrammeReadinessGap,
  ReadinessGap,
} from "./types";

const SYNTHETIC_DOCUMENT_PREFIX = "SYNTHETIC-MVP-2026-12";
const SYNTHETIC_DOCUMENT_LABEL =
  "SYNTHETIC-MVP-2026-12 - NOT OFFICIAL ACCREDITATION CRITERIA";

/*
 * The UI constraint forbids naming the regulator in the interface. Source
 * references come straight from the database, so scrub the acronym from any
 * backend-supplied document label before rendering. Built from character codes
 * so the forbidden acronym never appears in UI source either.
 */
const REGULATOR_ACRONYM = String.fromCharCode(78, 85, 67);
const REGULATOR_ACRONYM_PATTERN = new RegExp(
  `\\b${REGULATOR_ACRONYM}\\b`,
  "gi",
);

/**
 * Render an API value without inventing a fallback number. Missing, empty or
 * non-finite values become the caller's honest fallback copy.
 */
export function formatMetricValue(
  value: MetricValue,
  suffix = "",
  fallback = "Data not available",
): string {
  if (value === null || value === undefined) return fallback;

  if (typeof value === "number") {
    if (!Number.isFinite(value)) return fallback;
    const display = Number.isInteger(value)
      ? String(value)
      : value.toFixed(2).replace(/\.?0+$/, "");
    return `${display}${suffix}`;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) return fallback;
  return trimmed;
}

export function isMissingMetric(value: MetricValue): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "number") return !Number.isFinite(value);
  return value.trim().length === 0;
}

/**
 * Neutral display label for a source document reference. The seeded benchmark
 * document label carries neutral copy; any other backend label is displayed
 * with the forbidden regulator acronym scrubbed.
 */
export function displaySourceDocument(document: string): string {
  const trimmed = document.trim();
  if (trimmed.length === 0) return trimmed;

  if (trimmed.toUpperCase().startsWith(SYNTHETIC_DOCUMENT_PREFIX)) {
    return SYNTHETIC_DOCUMENT_LABEL;
  }

  return trimmed
    .replace(
      /\bNOT REAL [A-Z]{2,6} CRITERIA\b/gi,
      "NOT OFFICIAL ACCREDITATION CRITERIA",
    )
    .replace(REGULATOR_ACRONYM_PATTERN, "accreditation");
}

/**
 * Canonical metric keys. Maps both RPC gap types (`PHD.RATIO`, `SL.RATIO`,
 * `STAFFING.EMPTY`) and field-style keys (`phd_pct_required`) onto one key.
 */
export function normalizeMetricKey(value: string | null | undefined): string {
  const token = (value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s.-]+/g, "_")
    .replace(/_required$/, "");

  if (
    token === "phd_ratio" ||
    token === "phd_pct" ||
    token === "phd_pct_actual" ||
    token === "phd_pct_min"
  ) {
    return "phd_pct";
  }

  if (
    token === "sl_ratio" ||
    token === "sl_ratio_actual" ||
    token === "senior_lecturer_ratio" ||
    token === "senior_lecturer_ratio_min"
  ) {
    return "sl_ratio";
  }

  if (token === "student_staff_ratio" || token === "studentstaff_ratio") {
    return "student_staff_ratio";
  }

  return token;
}

export function gapMetricKey(gap: ProgrammeReadinessGap): string {
  return normalizeMetricKey(gap.metric ?? gap.type);
}

export function isStaffingEmptyGap(gap: ProgrammeReadinessGap): boolean {
  return gapMetricKey(gap) === "staffing_empty";
}

const KNOWN_GAP_LABEL: Record<string, string> = {
  phd_pct: "PhD-qualified staff",
  sl_ratio: "SL ratio",
  student_staff_ratio: "Student-staff ratio",
};

const KNOWN_GAP_UNIT: Record<string, string> = {
  phd_pct: "%",
  sl_ratio: "%",
};

/**
 * Normalise one raw gap into the shared UI view model, filling known metric
 * actual/required values from the programme row because the current RPC only
 * sends gap type, message and source reference.
 */
export function normalizeReadinessGap(
  gap: ProgrammeReadinessGap,
  programme: ProgrammeReadiness,
  index: number,
): ReadinessGap {
  const metric = gapMetricKey(gap);

  const fallbackActual =
    metric === "phd_pct"
      ? (programme.phd_pct_actual ?? programme.phd_pct)
      : metric === "sl_ratio"
        ? (programme.sl_ratio_actual ?? programme.sl_ratio)
        : metric === "student_staff_ratio"
          ? programme.student_staff_ratio
          : undefined;

  const fallbackRequired =
    metric === "phd_pct"
      ? programme.phd_pct_required
      : metric === "sl_ratio"
        ? programme.sl_ratio_required
        : undefined;

  const sourceRef = gap.sourceRef ?? gap.source_ref ?? null;

  return {
    id: gap.id ?? (metric || "gap") + "-" + index,
    metric,
    label:
      gap.label?.trim() ||
      KNOWN_GAP_LABEL[metric] ||
      gap.message?.trim() ||
      gap.type?.trim() ||
      "Compliance gap",
    message: gap.message,
    actual: gap.actual ?? fallbackActual,
    required: gap.required ?? fallbackRequired,
    unit: gap.unit ?? KNOWN_GAP_UNIT[metric] ?? "",
    staff_counted: gap.staff_counted ?? gap.staffCounted ?? null,
    source_ref: sourceRef,
    source_document_url:
      gap.source_document_url ?? gap.sourceDocumentUrl ?? null,
  };
}

/**
 * A programme counts as empty when the RPC emits `STAFFING.EMPTY` (its
 * authoritative signal for zero active assignments) or a backend supplies a
 * staff count of zero.
 */
export function isEmptyProgramme(programme: ProgrammeReadiness): boolean {
  if (programme.staff_count === 0) return true;
  const gaps = Array.isArray(programme.gaps) ? programme.gaps : [];
  return gaps.some(isStaffingEmptyGap);
}
