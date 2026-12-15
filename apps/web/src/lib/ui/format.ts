/**
 * Display formatting.
 *
 * Every formatter pins its time zone and locale. Server Components and Client
 * Components both render these values, and an unpinned `Intl` call would emit
 * different strings on each and trip React's hydration check.
 */

const DATE = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const DATE_TIME = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
  timeZoneName: "short",
});

const DATE_TIME_LONG = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  timeZone: "UTC",
  timeZoneName: "short",
});

const MISSING_DATE = "\u2013";

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return MISSING_DATE;
  return DATE.format(new Date(iso));
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return MISSING_DATE;
  return DATE_TIME.format(new Date(iso));
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return MISSING_DATE;
  return DATE_TIME_LONG.format(new Date(iso));
}

/** Confidence is stored to two decimal places (extraction contract). */
export function formatConfidence(value: number): string {
  return value.toFixed(2);
}

/** Normalised bbox coordinates are stored to four decimal places. */
export function formatBboxPart(value: number): string {
  return value.toFixed(4);
}

export function initialsOf(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]!.charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1]!.charAt(0) : "";
  return `${first}${last}`.toUpperCase();
}

/** Human label for a snake_case field name, keeping the domain prefix. */
export function fieldLabel(fieldName: string): string {
  const [domain, ...rest] = fieldName.split(".");
  const head = domain ? `${domain}` : fieldName;
  const tail = rest.join(" ").replaceAll("_", " ");
  return tail ? `${head} · ${tail}` : head.replaceAll("_", " ");
}

/**
 * Hash columns keep the head and tail visible and let the middle elide. The
 * full value is always available to assistive technology and in the detail
 * panel; the truncation is presentational only.
 */
export function truncateHash(hash: string, head = 10, tail = 8): string {
  if (hash.length <= head + tail + 1) return hash;
  return `${hash.slice(0, head)}\u2026${hash.slice(-tail)}`;
}

/**
 * Compare the two digests the database returns for a row. This is a string
 * comparison of server-computed values: the UI never recomputes a hash
 * (ADR-003 enforcement, `audit_chain_verification`).
 */
export function hashesMatch(stored: string, recomputed: string): boolean {
  return stored.length > 0 && stored === recomputed;
}

export function pluralise(count: number, singular: string, plural?: string): string {
  return count === 1 ? singular : (plural ?? `${singular}s`);
}

/**
 * Binary file size, matching the "maximum 20 MB" limit in the permissions
 * matrix. Spelled out rather than `Intl.NumberFormat` so the string cannot
 * change with the runtime locale.
 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kilobytes = bytes / 1024;
  if (kilobytes < 1024) return `${kilobytes.toFixed(0)} KB`;
  return `${(kilobytes / 1024).toFixed(1)} MB`;
}
