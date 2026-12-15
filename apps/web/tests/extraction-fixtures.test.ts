/**
 * End-to-end checks over the synthetic extraction fixtures.
 *
 * Contract: docs/ai-extraction-contract.md and
 * docs/mvp-acceptance-criteria.md ("Definition of done" 4). These tests do not
 * exercise a live model: they prove the pre-extracted fixture JSON validates
 * against the model-output schema, is scored by the cross-field rules, and
 * yields the honest status and cacheability the contract requires.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  CACHEABLE_CONFIDENCE_FLOOR,
  CACHE_TTL_DAYS,
  CURRENT_PROMPT_VERSION,
  cacheKeyEquals,
  cacheKeySchema,
  contentSha256Schema,
  formatCacheKey,
  isCacheable,
  isCacheEntryFresh,
} from "@/lib/extraction/cache";
import { buildExtractedFields, deriveExtractionStatus } from "@/lib/extraction/status";
import { findCrossFieldViolations, type CrossFieldContext } from "@/lib/extraction/rules";
import { parseModelOutput } from "@/lib/extraction/schema";
import { FIELD_NAMES, type ExtractedField, type ModelField, type ModelOutput } from "@/lib/extraction/types";

const FIXTURE_DIR = new URL("../fixtures/", import.meta.url);
const TENANT_A = "a0000000-0000-4000-8000-000000000001";
const TENANT_B = "b0000000-0000-4000-8000-000000000002";

/** Synthetic staff context matching the seeded Chiamaka Eze record. */
const STAFF_CONTEXT: CrossFieldContext = {
  staffId: "AUT/CS/0194",
  appointmentStartDate: "2019-09-02",
  qualificationYear: 2018,
};

function readJsonFixture<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(`extractions/${name}`, FIXTURE_DIR), "utf8")) as T;
}

function readPdfFixture(): Buffer {
  return readFileSync(new URL("documents/phd-certificate-2019.pdf", FIXTURE_DIR));
}

interface ScoredFixture {
  model: ModelOutput;
  violations: ReturnType<typeof findCrossFieldViolations>;
  fields: ExtractedField[];
  statuses: Record<string, number>;
}

function scoreFixture(name: string): ScoredFixture {
  const raw = readJsonFixture<unknown>(name);
  const model = parseModelOutput(raw, FIELD_NAMES);
  const violations = findCrossFieldViolations(model.fields, STAFF_CONTEXT);
  const fields = buildExtractedFields(model.fields, violations);
  const statuses: Record<string, number> = {};
  for (const field of fields) {
    statuses[field.validationStatus] = (statuses[field.validationStatus] ?? 0) + 1;
  }
  return { model, violations, fields, statuses };
}

describe("fixture PDF and cache identity", () => {
  it("stores a non-empty synthetic PDF that does not mention a real institution's endorsement", () => {
    const bytes = readPdfFixture();

    expect(bytes.length).toBeGreaterThan(500);
    expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const text = bytes.toString("latin1");
    expect(text).toContain("SYNTHETIC FIXTURE");
    expect(text).toContain("Issue date: 2019-11-14");
    expect(text).toContain("Qualification year: 2018");
    expect(text).toContain("AUT/PhD/2019/0417");
    expect(text).toContain("Chiamaka Eze");
  });

  it("keys the cache by institution, SHA-256 of raw file bytes and prompt version", () => {
    const digest = createHash("sha256").update(readPdfFixture()).digest("hex");

    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(contentSha256Schema.safeParse(digest).success).toBe(true);
    expect(contentSha256Schema.safeParse(digest.toUpperCase()).success).toBe(false);

    const keyA = cacheKeySchema.parse({
      institutionId: TENANT_A,
      contentSha256: digest,
      promptVersion: CURRENT_PROMPT_VERSION,
    });
    const keyB = cacheKeySchema.parse({
      institutionId: TENANT_B,
      contentSha256: digest,
      promptVersion: CURRENT_PROMPT_VERSION,
    });

    expect(CURRENT_PROMPT_VERSION).toBe("extract-v1");
    expect(formatCacheKey(keyA)).toBe(`${TENANT_A}:${digest}:extract-v1`);
    expect(cacheKeyEquals(keyA, keyA)).toBe(true);
    // Identical bytes never share a cache entry across tenants.
    expect(cacheKeyEquals(keyA, keyB)).toBe(false);
    expect(formatCacheKey(keyA)).not.toBe(formatCacheKey(keyB));
  });

  it("expires cache rows after 30 days and treats the exact boundary as stale", () => {
    const createdAt = new Date("2026-11-01T00:00:00Z");
    const day = 86_400_000;

    expect(CACHE_TTL_DAYS).toBe(30);
    expect(isCacheEntryFresh(createdAt, new Date(createdAt.getTime() + 29 * day))).toBe(true);
    expect(
      isCacheEntryFresh(createdAt, new Date(createdAt.getTime() + 30 * day - 1)),
    ).toBe(true);
    expect(isCacheEntryFresh(createdAt, new Date(createdAt.getTime() + 30 * day))).toBe(false);
  });

  it("refuses to cache a failed extraction whose every confidence is below 0.4", () => {
    const failed: Pick<ExtractedField, "confidence">[] = [
      { confidence: 0 },
      { confidence: 0.12 },
      { confidence: 0.39 },
    ];

    expect(CACHEABLE_CONFIDENCE_FLOOR).toBe(0.4);
    expect(isCacheable(failed)).toBe(false);
    expect(isCacheable([...failed, { confidence: 0.4 }])).toBe(true);
    expect(isCacheable([])).toBe(false);
  });
});

describe("clean extraction fixture", () => {
  it("validates every requested field and scores every field valid with no violations", () => {
    const scored = scoreFixture("phd-certificate-2019.clean.json");

    expect(scored.model.documentType).toBe("phd_certificate");
    expect(scored.model.fields).toHaveLength(FIELD_NAMES.length);
    expect(new Set(scored.model.fields.map((field: ModelField) => field.fieldName))).toEqual(
      new Set(FIELD_NAMES),
    );
    expect(scored.violations).toEqual([]);
    expect(scored.fields).toHaveLength(FIELD_NAMES.length);
    expect(scored.fields.every((field) => field.validationStatus === "valid")).toBe(true);
    expect(scored.fields.every((field) => field.confidence >= 0.7)).toBe(true);
    expect(scored.fields.every((field) => field.value !== null)).toBe(true);
  });

  it("stays flagged until a human verifies it and becomes verified only after verification", () => {
    const scored = scoreFixture("phd-certificate-2019.clean.json");

    expect(deriveExtractionStatus({ fields: scored.fields })).toBe("flagged");
    expect(deriveExtractionStatus({ fields: scored.fields, verified: true })).toBe("verified");
    expect(deriveExtractionStatus({ fields: scored.fields, processing: true })).toBe("processing");
    expect(isCacheable(scored.fields)).toBe(true);
  });
});

describe("messy extraction fixture", () => {
  it("reports exactly the certificate issue-date mismatch while preserving the model value", () => {
    const scored = scoreFixture("phd-certificate-2019.messy.json");

    expect(scored.violations).toHaveLength(1);
    expect(scored.violations[0]).toMatchObject({
      rule: "M2",
      fieldName: "certificate.issue_date",
    });
    expect(scored.violations[0]?.message).toContain("2019");
    expect(scored.violations[0]?.message).toContain("2018");

    const issueDate = scored.fields.find(
      (field) => field.fieldName === "certificate.issue_date",
    );
    expect(issueDate).toMatchObject({
      value: "2019-11-14",
      validationStatus: "mismatch",
      confidence: 0.93,
    });
    expect(scored.fields.find((field) => field.fieldName === "qualification.year"))
      .toMatchObject({ value: 2018, validationStatus: "low_confidence" });
    expect(scored.fields.find((field) => field.fieldName === "certificate.serial"))
      .toMatchObject({ validationStatus: "low_confidence" });
    expect(scored.fields.find((field) => field.fieldName === "staff.date_of_birth"))
      .toMatchObject({ value: null, validationStatus: "unreadable" });
  });

  it("yields six valid, two low-confidence, one mismatch and four unreadable fields; row flagged", () => {
    const scored = scoreFixture("phd-certificate-2019.messy.json");

    expect(scored.statuses).toEqual({
      valid: 6,
      low_confidence: 2,
      mismatch: 1,
      unreadable: 4,
    });
    expect(deriveExtractionStatus({ fields: scored.fields })).toBe("flagged");
    expect(isCacheable(scored.fields)).toBe(true);
    expect(
      deriveExtractionStatus({ fields: scored.fields, verified: true }),
    ).toBe("flagged");
  });

  it("does not alter the parsed model output when building stored fields", () => {
    const raw = readJsonFixture<unknown>("phd-certificate-2019.messy.json");
    const before = JSON.stringify(raw);
    const model = parseModelOutput(raw, FIELD_NAMES);
    const fields = buildExtractedFields(model.fields, findCrossFieldViolations(model.fields, STAFF_CONTEXT));

    expect(JSON.stringify(raw)).toBe(before);
    expect(model.fields.find((field) => field.fieldName === "certificate.issue_date")?.value)
      .toBe("2019-11-14");
    expect(fields.every((field) => field.humanOverride === undefined)).toBe(true);
  });
});

describe("unreadable extraction fixture", () => {
  it("scores all thirteen fields unreadable and derives an unreadable, non-cacheable row", () => {
    const raw = readJsonFixture<Record<string, unknown>>(
      "phd-certificate-2019.unreadable.json",
    );
    const scored = scoreFixture("phd-certificate-2019.unreadable.json");

    expect(scored.model.fields).toHaveLength(FIELD_NAMES.length);
    expect(scored.violations).toEqual([]);
    expect(scored.statuses).toEqual({ unreadable: FIELD_NAMES.length });
    expect(scored.fields.every((field) => field.value === null)).toBe(true);
    expect(scored.fields.every((field) => field.confidence === 0)).toBe(true);
    expect(deriveExtractionStatus({ fields: scored.fields })).toBe("unreadable");
    expect(isCacheable(scored.fields)).toBe(false);
    expect(raw).toHaveProperty("documentType", "phd_certificate");
  });

  it("also treats an extraction with zero fields as unreadable", () => {
    expect(deriveExtractionStatus({ fields: [] })).toBe("unreadable");
  });
});
