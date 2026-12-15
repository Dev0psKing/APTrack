/**
 * Cache identity, freshness and eligibility tests.
 * Contract: docs/ai-extraction-contract.md, "Caching".
 */

import { describe, expect, it } from "vitest";

import {
  CACHE_TTL_DAYS,
  CURRENT_PROMPT_VERSION,
  cacheKeyEquals,
  cacheKeySchema,
  formatCacheKey,
  isCacheEntryFresh,
  isCacheable,
} from "./cache";

const INSTITUTION_A = "11111111-1111-4111-8111-111111111111";
const INSTITUTION_B = "22222222-2222-4222-8222-222222222222";
const HASH = "a".repeat(64);

const KEY = { institutionId: INSTITUTION_A, contentSha256: HASH, promptVersion: "extract-v1" };

const MS_PER_DAY = 86_400_000;
const NOW = new Date(Date.UTC(2026, 11, 15, 12, 0, 0));

describe("cache key", () => {
  it("pins the prompt version the acceptance criteria expect", () => {
    expect(CURRENT_PROMPT_VERSION).toBe("extract-v1");
  });

  it("accepts a three-part key", () => {
    expect(cacheKeySchema.safeParse(KEY).success).toBe(true);
  });

  it("rejects a hash that is not 64 lowercase hex characters", () => {
    for (const contentSha256 of ["abc", HASH.toUpperCase(), "g".repeat(64), HASH.slice(1)]) {
      expect(cacheKeySchema.safeParse({ ...KEY, contentSha256 }).success, contentSha256).toBe(
        false,
      );
    }
  });

  it("rejects a missing institution, so the cache can never be global", () => {
    const { institutionId, ...withoutInstitution } = KEY;

    expect(institutionId).toBeDefined();
    expect(cacheKeySchema.safeParse(withoutInstitution).success).toBe(false);
  });

  it("renders a stable log form", () => {
    expect(formatCacheKey(KEY)).toBe(`${INSTITUTION_A}:${HASH}:extract-v1`);
  });

  it("compares every part of the key", () => {
    expect(cacheKeyEquals(KEY, { ...KEY })).toBe(true);
    expect(cacheKeyEquals(KEY, { ...KEY, institutionId: INSTITUTION_B })).toBe(false);
    expect(cacheKeyEquals(KEY, { ...KEY, contentSha256: "b".repeat(64) })).toBe(false);
    expect(cacheKeyEquals(KEY, { ...KEY, promptVersion: "extract-v2" })).toBe(false);
  });
});

describe("30-day expiry", () => {
  it("treats a fresh row as usable", () => {
    expect(isCacheEntryFresh(new Date(NOW.getTime() - MS_PER_DAY), NOW)).toBe(true);
  });

  it("treats a row exactly 30 days old as stale", () => {
    const createdAt = new Date(NOW.getTime() - CACHE_TTL_DAYS * MS_PER_DAY);

    expect(isCacheEntryFresh(createdAt, NOW)).toBe(false);
  });

  it("treats a row one millisecond inside the window as usable", () => {
    const createdAt = new Date(NOW.getTime() - CACHE_TTL_DAYS * MS_PER_DAY + 1);

    expect(isCacheEntryFresh(createdAt, NOW)).toBe(true);
  });

  it("treats a row older than 30 days as stale", () => {
    expect(isCacheEntryFresh(new Date(NOW.getTime() - 90 * MS_PER_DAY), NOW)).toBe(false);
  });
});

describe("cacheability", () => {
  it("does not cache an extraction with no fields", () => {
    expect(isCacheable([])).toBe(false);
  });

  it("does not cache an extraction whose fields are all below 0.4", () => {
    expect(isCacheable([{ confidence: 0.39 }, { confidence: 0 }])).toBe(false);
  });

  it("caches an extraction with one field at exactly 0.4", () => {
    expect(isCacheable([{ confidence: 0.39 }, { confidence: 0.4 }])).toBe(true);
  });
});
