/**
 * Extraction cache identity, freshness and eligibility.
 *
 * Contract: docs/ai-extraction-contract.md, "Caching". The key is
 * `(institution_id, SHA-256 of the raw file bytes, prompt_version)`.
 *
 * Two rules matter more than the rest:
 *
 * - **Never shared across institutions.** The tenant id is part of the primary
 *   key, so a cache lookup cannot answer with data from another tenant.
 * - **A cache hit is re-scored.** The staff record may have changed between the
 *   first extraction and the reuse, so cross-field rules and status derivation
 *   always run again on the cached fields.
 *
 * This module is pure. It composes and compares keys; the worker hashes the
 * bytes and talks to the database.
 */

import { z } from "zod";

import type { ExtractedField } from "./types";

/**
 * Part of the cache key. It changes whenever the prompt text, the field
 * vocabulary, the output schema or the model identifier changes.
 */
export const CURRENT_PROMPT_VERSION = "extract-v1";

/** Rows older than this are ignored on lookup. */
export const CACHE_TTL_DAYS = 30;

/** At least one field at or above this confidence makes an extraction cacheable. */
export const CACHEABLE_CONFIDENCE_FLOOR = 0.4;

const MS_PER_DAY = 86_400_000;

/** Lowercase hex SHA-256 of the raw file bytes. */
export const contentSha256Schema = z
  .string()
  .regex(/^[0-9a-f]{64}$/, {
    error: "contentSha256 must be 64 lowercase hexadecimal characters (SHA-256 of the raw bytes).",
  });

export const cacheKeySchema = z.strictObject({
  institutionId: z.uuid({ error: "institutionId must be a UUID; the cache is never shared across tenants." }),
  contentSha256: contentSha256Schema,
  promptVersion: z.string().min(1).max(64),
});

export type CacheKey = z.output<typeof cacheKeySchema>;

/** Stable rendering for logs and audit content. Never use it as a table key. */
export function formatCacheKey(key: CacheKey): string {
  return `${key.institutionId}:${key.contentSha256}:${key.promptVersion}`;
}

/** Exact comparison of the three-part primary key. */
export function cacheKeyEquals(left: CacheKey, right: CacheKey): boolean {
  return (
    left.institutionId === right.institutionId &&
    left.contentSha256 === right.contentSha256 &&
    left.promptVersion === right.promptVersion
  );
}

/**
 * True when a cache row may still answer a lookup.
 *
 * The database expresses this as `created_at > now() - interval '30 days'`. The
 * clock is injected here so the predicate is testable and so the worker, not
 * this module, owns the time read.
 */
export function isCacheEntryFresh(createdAt: Date, now: Date): boolean {
  const age = now.getTime() - createdAt.getTime();

  return age < CACHE_TTL_DAYS * MS_PER_DAY;
}

/**
 * True when an extraction may be written to the cache.
 *
 * Only successful extractions are cached, defined by the contract as at least
 * one field with `confidence >= 0.4`. Failures stay out of the cache so a
 * transient provider outage cannot poison it.
 */
export function isCacheable(fields: readonly Pick<ExtractedField, "confidence">[]): boolean {
  return fields.some((field) => field.confidence >= CACHEABLE_CONFIDENCE_FLOOR);
}
