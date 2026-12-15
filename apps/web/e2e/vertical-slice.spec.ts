/**
 * Playwright vertical-slice evidence for the APTrack MVP (docs/mvp-acceptance-criteria.md).
 *
 * What these tests prove today: every screen the Frontend Agent built behaves as
 * its contracts describe on synthetic demo data, including validation, honest
 * "nothing was sent" states for missing mutation handlers, overlay geometry,
 * read-only verified extractions, hash disclosures, theme persistence and
 * rollback. Each test also asserts that the browser emits no console error and
 * no uncaught exception, and write-path tests assert zero non-GET requests.
 *
 * What these tests cannot prove yet (reported as blocked in tests/QA_REPORT.md):
 * sign-in, RLS-scoped reads, seeded database rows, storage upload, extraction
 * verification persistence, approval persistence and verify_audit_chain. There
 * is no src/app/api route, auth middleware or request-scoped reader in this
 * build, and the screens say so themselves. No test below fabricates a database
 * success or treats demo data as a persisted record.
 */

import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const BASE_URL = "http://127.0.0.1:3123";
const SYNTHETIC_PDF = readFileSync(
  fileURLToPath(new URL("../fixtures/documents/phd-certificate-2019.pdf", import.meta.url)),
);
const CHIAMAKA_ID = "10000000-0000-4000-8000-000000000001";

type BrowserDiagnostics = {
  errors: string[];
  allowed: RegExp[];
};

const diagnostics = new WeakMap<Page, BrowserDiagnostics>();

test.beforeEach(async ({ page }, testInfo) => {
  const state: BrowserDiagnostics = { errors: [], allowed: [] };
  diagnostics.set(page, state);

  page.on("pageerror", (error) => {
    state.errors.push(`pageerror: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() === "error") {
      const location = message.location();
      const where = location.url ? ` [${location.url}]` : "";
      state.errors.push(`console.error: ${message.text()}${where}`);
    }
  });

  testInfo.annotations.push({
    type: "qa-limitation",
    description:
      "UI-level evidence against synthetic demo data. Database-backed persistence, RLS and auth are blocked and listed in tests/QA_REPORT.md.",
  });
});

test.afterEach(async ({ page }) => {
  const state = diagnostics.get(page);
  if (!state) return;
  const unexpected = state.errors.filter(
    (entry) => !state.allowed.some((pattern) => pattern.test(entry)),
  );
  expect(unexpected, "browser emitted console errors or uncaught exceptions").toEqual([]);
});

function allowExpectedConsoleError(page: Page, pattern: RegExp): void {
  const state = diagnostics.get(page);
  if (!state) throw new Error("Diagnostics fixture was not installed for this page");
  state.allowed.push(pattern);
}

/** Records every non-GET request so tests can assert that nothing was written. */
function trackWrites(page: Page): string[] {
  const writes: string[] = [];
  page.on("request", (request) => {
    const method = request.method();
    if (method !== "GET" && method !== "HEAD") {
      writes.push(`${method} ${request.url()}`);
    }
  });
  return writes;
}

/** Records request method + pathname after the caller clears the array. */
function trackRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => {
    requests.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  return requests;
}

function fieldItem(page: Page, dialog: Locator, label: string): Locator {
  return dialog
    .locator("ol > li")
    .filter({ has: page.getByText(label, { exact: true }) });
}

async function openFlaggedExtraction(page: Page): Promise<Locator> {
  await page.goto("/extractions");
  await page
    .getByRole("button", { name: "Review extraction for phd-certificate-2019.pdf" })
    .click();
  const dialog = page.getByRole("dialog", { name: "phd-certificate-2019.pdf" });
  await expect(dialog).toBeVisible();
  return dialog;
}

interface ThemeState {
  mode: string | null;
  bg: string;
  surface: string;
  text: string;
  textMuted: string;
  focusRing: string;
  accent: string;
  accentText: string;
  bodyColor: string;
  bodyBackground: string;
}

async function readThemeState(page: Page): Promise<ThemeState> {
  return page.evaluate(() => {
    const root = document.documentElement;
    const rootStyle = getComputedStyle(root);
    const bodyStyle = getComputedStyle(document.body);
    const token = (name: string) => rootStyle.getPropertyValue(name).trim();
    return {
      mode: root.dataset.theme ?? null,
      bg: token("--bg"),
      surface: token("--surface"),
      text: token("--text"),
      textMuted: token("--text-muted"),
      focusRing: token("--focus-ring"),
      accent: token("--accent"),
      accentText: token("--accent-text"),
      bodyColor: bodyStyle.color,
      bodyBackground: bodyStyle.backgroundColor,
    };
  });
}

function parseColor(value: string): { r: number; g: number; b: number } {
  const trimmed = value.trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(trimmed);
  if (hex) {
    const numeric = Number.parseInt(hex[1]!, 16);
    return { r: (numeric >> 16) & 255, g: (numeric >> 8) & 255, b: numeric & 255 };
  }
  const rgb = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(trimmed);
  if (rgb) {
    return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) };
  }
  throw new Error(`Unrecognised colour value: ${value}`);
}

function luminance(color: { r: number; g: number; b: number }): number {
  const linear = (channel: number) => {
    const normalized = channel / 255;
    return normalized <= 0.04045
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b)
  );
}

function contrastRatio(foreground: string, background: string): number {
  const first = luminance(parseColor(foreground));
  const second = luminance(parseColor(background));
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

function expectThemeContrast(state: ThemeState): void {
  expect(contrastRatio(state.text, state.bg)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(state.textMuted, state.bg)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(state.accentText, state.accent)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(state.focusRing, state.bg)).toBeGreaterThanOrEqual(3);
  expect(contrastRatio(state.focusRing, state.surface)).toBeGreaterThanOrEqual(3);
  expect(parseColor(state.bodyColor)).toEqual(parseColor(state.text));
  expect(parseColor(state.bodyBackground)).toEqual(parseColor(state.bg));
}

function parseHashTooltip(title: string): { stored: string; recomputed: string } {
  const match = /^Stored ([0-9a-f]{64})\nRecomputed ([0-9a-f]{64})\nVerified$/.exec(title);
  if (!match) {
    throw new Error(`Unexpected audit hash tooltip: ${JSON.stringify(title)}`);
  }
  return { stored: match[1]!, recomputed: match[2]! };
}

// ---------------------------------------------------------------------------
// Step 1: sign-in validation and staff registry
// ---------------------------------------------------------------------------

test.describe("step 1: sign-in and staff registry", () => {
  test("sign-in validates locally, refuses to invent a session and sends nothing", async ({
    page,
  }) => {
    const writes = trackWrites(page);
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(
      page.getByText(
        "Enter the email address your institution issued, for example name@a.test.",
      ),
    ).toBeVisible();
    await expect(
      page.getByText("Passwords are at least 8 characters. Check the password and try again."),
    ).toBeVisible();
    await expect(page.locator("#email")).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("#password")).toHaveAttribute("aria-invalid", "true");

    await page.getByLabel("Institutional email").fill("admin@a.test");
    await page.getByLabel("Password").fill("synthetic-password-1");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();

    await expect(
      page.getByText("Sign-in could not be completed", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(/Sign-in is not connected in this build\. Nothing was sent\./),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("link", { name: "Staff Registry" })).toHaveCount(0);
    expect(writes, "the sign-in form must not issue a write request").toEqual([]);
  });

  test("staff registry narrows demo records and opens a dossier sheet", async ({ page }) => {
    await page.goto("/staff");
    await expect(page.getByRole("heading", { name: "Staff Registry", exact: true })).toBeVisible();
    await expect(page.getByText("Institution-wide scope", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("7 records", { exact: true })).toBeVisible();
    await expect(page.locator("tbody tr")).toHaveCount(7);

    const search = page.getByLabel("Search staff registry");
    await search.fill("Computer Science");
    await expect(page.locator("tbody tr")).toHaveCount(4);
    await expect(page.locator("p[aria-live='polite'] span[aria-hidden='true']")).toHaveText(
      "4 of 7 records",
    );
    const filteredRows = page.locator("tbody tr");
    for (const name of ["Chiamaka Eze", "Musa Bello", "Ibrahim Danjuma", "Halima Suleiman"]) {
      await expect(filteredRows.filter({ hasText: name })).toHaveCount(1);
    }
    await expect(filteredRows.filter({ hasText: "Ngozi Umeh" })).toHaveCount(0);
    await expect(filteredRows.filter({ hasText: "Tunde Bakare" })).toHaveCount(0);

    await filteredRows
      .filter({ hasText: "Chiamaka Eze" })
      .getByRole("button")
      .first()
      .click();
    const dossier = page.getByRole("dialog", { name: "Chiamaka Eze" });
    await expect(dossier).toBeVisible();
    await expect(dossier.getByText("Staff record · AUT/CS/0194")).toBeVisible();
    await expect(dossier.getByText("c.eze@a.test", { exact: true })).toBeVisible();
    await expect(
      dossier.getByText("Doctor of Philosophy, Computer Science", { exact: true }),
    ).toBeVisible();
    await expect(dossier.getByText("Unverified", { exact: true })).toBeVisible();
    await expect(dossier.getByText("APP-2026-014", { exact: true })).toBeVisible();
    await expect(dossier.getByText("Submitted", { exact: true })).toBeVisible();
    await dossier.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dossier).toBeHidden();

    await search.fill("no-such-member");
    await expect(page.locator("tbody tr")).toHaveCount(0);
    await expect(page.getByText("No staff match that search", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Clear search", exact: true }).click();
    await expect(page.locator("tbody tr")).toHaveCount(7);
    await expect(search).toHaveValue("");
  });
});

// ---------------------------------------------------------------------------
// Step 2: create application, validate and recover from rejected uploads
// ---------------------------------------------------------------------------

test.describe("step 2: new promotion application and evidence upload", () => {
  test("validates the form, rejects bad files while accepting a good one and writes nothing", async ({
    page,
  }) => {
    const writes = trackWrites(page);
    await page.goto("/applications/new");
    await expect(
      page.getByRole("heading", { name: "New promotion application", exact: true }),
    ).toBeVisible();

    const policyText = page.getByText("synthetic-demo-2026.1", { exact: true });
    await expect(policyText.first()).toBeVisible();

    const staffSelect = page.getByLabel("Staff member", { exact: true });
    const optionLabels = await staffSelect.locator("option").allTextContents();
    expect(optionLabels).toHaveLength(5);
    const joinedOptions = optionLabels.join(" | ");
    expect(joinedOptions).toContain("Chiamaka Eze");
    expect(joinedOptions).toContain("Ngozi Umeh");
    expect(joinedOptions).toContain("Tunde Bakare");
    expect(joinedOptions).toContain("Halima Suleiman");
    expect(joinedOptions).not.toContain("Musa Bello");
    expect(joinedOptions).not.toContain("Fatima Bello");
    expect(joinedOptions).not.toContain("Ibrahim Danjuma");

    const declaration = page.getByRole("checkbox");
    const fileInput = page.locator("input[type='file']");
    await expect(fileInput).toHaveAttribute(
      "accept",
      "application/pdf,image/png,image/jpeg",
    );

    const submit = page.getByRole("button", { name: "Submit application", exact: true });
    await submit.click();
    await expect(
      page.getByText("Select the staff member this application is for.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Confirm the declaration before submitting. It records that a human checked the evidence.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByText(/Attach at least one evidence document/),
    ).toHaveCount(0);

    await staffSelect.selectOption({ value: CHIAMAKA_ID });
    await expect(page.getByText("AUT/CS/0194", { exact: true })).toBeVisible();
    const qualifications = page
      .locator("dt", { hasText: "Qualifications" })
      .locator("xpath=following-sibling::dd");
    await expect(qualifications).toContainText("2 recorded");
    await expect(qualifications.getByText("1 verified", { exact: true })).toBeVisible();
    await declaration.check();

    await submit.click();
    await expect(
      page.getByText(
        "Attach at least one evidence document. The application cannot be submitted with an empty evidence set.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(fileInput).toHaveAttribute("aria-invalid", "true");

    await fileInput.setInputFiles([
      {
        name: "notes.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("synthetic notes, not a certificate"),
      },
      { name: "empty.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(0) },
      {
        name: "huge.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.alloc(20 * 1024 * 1024 + 1),
      },
    ]);

    const rejectedAll = page.getByRole("alert").filter({ hasText: "3 files were not attached" });
    await expect(rejectedAll).toBeVisible();
    await expect(rejectedAll.getByText(/notes\.txt.*Only PDF, PNG and JPEG can be attached\./)).toBeVisible();
    await expect(rejectedAll.getByText(/empty\.pdf.*is empty\. Export the document again/)).toBeVisible();
    await expect(rejectedAll.getByText(/huge\.pdf.*20\.0 MB.*limit is 20 MB per file\./)).toBeVisible();
    await expect(page.getByText("No documents attached yet.", { exact: true })).toBeVisible();

    await fileInput.setInputFiles([
      {
        name: "notes.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("synthetic notes, not a certificate"),
      },
      {
        name: "phd-certificate-2019.pdf",
        mimeType: "application/pdf",
        buffer: SYNTHETIC_PDF,
      },
    ]);

    const rejectedOne = page.getByRole("alert").filter({ hasText: "One file was not attached" });
    await expect(rejectedOne).toBeVisible();
    await expect(rejectedOne.getByText(/notes\.txt/)).toBeVisible();
    await expect(rejectedOne.getByText(/phd-certificate-2019\.pdf/)).toHaveCount(0);
    await expect(page.getByText("1 document attached.", { exact: true })).toBeVisible();
    await expect(page.getByText("phd-certificate-2019.pdf", { exact: true })).toBeVisible();
    await expect(page.getByText("PDF", { exact: true })).toBeVisible();
    await expect(
      page.getByText(/Attach at least one evidence document/),
    ).toHaveCount(0);

    await page.getByRole("button", { name: "Remove phd-certificate-2019.pdf" }).click();
    await expect(page.getByText("No documents attached yet.", { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        "At least one document is needed before the application can be submitted.",
        { exact: true },
      ),
    ).toBeVisible();

    await fileInput.setInputFiles({
      name: "phd-certificate-2019.pdf",
      mimeType: "application/pdf",
      buffer: SYNTHETIC_PDF,
    });
    // Scope to <main>: Next.js renders its own empty route-announcer with role=alert.
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
    await expect(page.getByText("1 document attached.", { exact: true })).toBeVisible();

    await submit.click();
    await expect(page.getByText("Application not submitted", { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        /The form validated and nothing was sent\. Creating an application needs the Backend agent's application route handler, which uploads each document to the private bucket and calls create_promotion_application\. No record was written and no audit event was appended\./,
      ),
    ).toBeVisible();
    await expect(staffSelect).toHaveValue(CHIAMAKA_ID);
    await expect(declaration).toBeChecked();
    await expect(page.getByText("phd-certificate-2019.pdf", { exact: true })).toBeVisible();

    await submit.click();
    await expect(
      page.getByText(
        /The form validated and nothing was sent\. Creating an application needs the Backend agent's application route handler/,
      ),
    ).toHaveCount(1);
    expect(writes, "the application form must not issue a write request").toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Step 3: extraction queue
// ---------------------------------------------------------------------------

test.describe("step 3: AI extraction queue", () => {
  test("shows the flagged row, prompt version, field counts and advisory notice", async ({
    page,
  }) => {
    await page.goto("/extractions");
    await expect(
      page.getByRole("heading", { name: "AI Extraction Queue", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Model output is advisory everywhere", { exact: true })).toBeVisible();
    await expect(page.getByText("1 extraction flagged", { exact: true })).toBeVisible();
    await expect(page.getByText("2 fields awaiting a decision", { exact: true })).toBeVisible();
    await expect(page.getByText("4 extractions in your institution.", { exact: true })).toBeVisible();

    const rows = page.locator("tbody tr");
    await expect(rows).toHaveCount(4);

    const flaggedRow = rows.filter({ hasText: "phd-certificate-2019.pdf" });
    await expect(flaggedRow).toHaveCount(1);
    await expect(flaggedRow).toContainText("Chiamaka Eze");
    await expect(flaggedRow).toContainText("APP-2026-014");
    await expect(flaggedRow.getByText("Flagged", { exact: true })).toBeVisible();
    await expect(flaggedRow.getByText("6 fields extracted", { exact: true })).toBeVisible();
    await expect(
      flaggedRow.getByText("2 fields still need a decision", { exact: true }),
    ).toBeVisible();
    await expect(flaggedRow.getByText("extract-v1", { exact: true })).toBeVisible();
    await expect(flaggedRow.getByText("fixture-extract-v1", { exact: true })).toBeVisible();
    await expect(
      flaggedRow.getByRole("button", { name: "Review extraction for phd-certificate-2019.pdf" }),
    ).toBeVisible();

    await expect(rows.filter({ hasText: "msc-certificate-2021.pdf" }).getByText("Verified", { exact: true })).toBeVisible();
    await expect(
      rows.filter({ hasText: "msc-certificate-2021.pdf" }).getByText("No field needs attention", { exact: true }),
    ).toBeVisible();
    await expect(rows.locator("td:nth-child(5)").filter({ hasText: "extract-v1" })).toHaveCount(4);
    await expect(
      page.getByRole("button", { name: "View extraction for msc-certificate-2021.pdf" }),
    ).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Step 4: flagged extraction overlay geometry
// ---------------------------------------------------------------------------

test.describe("step 4: flagged extraction mismatch", () => {
  test("shows all fields, marks the mismatch and positions the overlay at the stored bbox", async ({
    page,
  }) => {
    const dialog = await openFlaggedExtraction(page);
    await expect(dialog.getByText("Flagged extraction · page 1")).toBeVisible();
    await expect(dialog.getByText("Source · page 1", { exact: true })).toBeVisible();
    await expect(dialog.getByText("6 fields", { exact: true })).toBeVisible();
    await expect(
      dialog.getByText(/Chiamaka Eze · APP-2026-014 · fixture-extract-v1 \/ extract-v1/),
    ).toBeVisible();
    await expect(
      dialog.getByText(
        "This is a synthetic render of the fixture, not the stored file. The stored document is served through a signed URL scoped to this institution.",
      ),
    ).toBeVisible();

    const expectedFields = [
      {
        label: "qualification · award",
        value: "Doctor of Philosophy",
        status: "Valid",
        confidence: "0.94",
      },
      {
        label: "qualification · institution",
        value: "Alheri University of Technology",
        status: "Valid",
        confidence: "0.88",
      },
      {
        label: "qualification · year",
        value: "2018",
        status: "Low confidence",
        confidence: "0.66",
      },
      {
        label: "certificate · issue date",
        value: "2019-11-14",
        status: "Mismatch",
        confidence: "0.93",
      },
      {
        label: "certificate · serial",
        value: "AUT/PhD/2019/0417",
        status: "Low confidence",
        confidence: "0.58",
      },
      {
        label: "staff · date of birth",
        value: "No value extracted",
        status: "Unreadable",
        confidence: "0.00",
      },
    ] as const;

    for (const expected of expectedFields) {
      const item = fieldItem(page, dialog, expected.label);
      await expect(item).toHaveCount(1);
      await expect(item.getByText(expected.label, { exact: true })).toBeVisible();
      await expect(item.getByText(expected.value, { exact: true })).toBeVisible();
      await expect(item.getByText(expected.status, { exact: true })).toBeVisible();
      await expect(
        item.getByText(`Confidence ${expected.confidence}`, { exact: true }),
      ).toBeVisible();
    }

    await expect(dialog.getByText("Mismatch", { exact: true })).toHaveCount(1);
    await expect(dialog.getByText("Unreadable", { exact: true })).toHaveCount(1);
    await expect(dialog.getByText("Valid", { exact: true })).toHaveCount(2);
    await expect(dialog.getByText("Low confidence", { exact: true })).toHaveCount(2);

    const overlays = dialog.locator("button[aria-label$=', page 1']");
    await expect(overlays).toHaveCount(6);
    const issueOverlay = dialog.getByRole("button", {
      name: "certificate · issue date: 2019-11-14, page 1",
    });
    await expect(issueOverlay).toBeVisible();
    await expect(
      dialog.getByRole("button", {
        name: "staff · date of birth: No value extracted, page 1",
      }),
    ).toBeVisible();

    const geometry = await issueOverlay.evaluate((node) => {
      const element = node as HTMLElement;
      const rect = element.getBoundingClientRect();
      const parentRect = element.parentElement!.getBoundingClientRect();
      return {
        inlineLeft: element.style.left,
        inlineTop: element.style.top,
        inlineWidth: element.style.width,
        inlineHeight: element.style.height,
        ratioX: (rect.left - parentRect.left) / parentRect.width,
        ratioY: (rect.top - parentRect.top) / parentRect.height,
        ratioW: rect.width / parentRect.width,
        ratioH: rect.height / parentRect.height,
      };
    });
    expect(geometry.inlineLeft).toBe("22.4%");
    expect(geometry.inlineTop).toBe("61.8%");
    expect(geometry.inlineWidth).toBe("20.4%");
    expect(geometry.inlineHeight).toBe("3.8%");
    expect(geometry.ratioX).toBeCloseTo(0.224, 2);
    expect(geometry.ratioY).toBeCloseTo(0.618, 2);
    expect(geometry.ratioW).toBeCloseTo(0.204, 2);
    expect(geometry.ratioH).toBeCloseTo(0.038, 2);

    await expect(issueOverlay).toHaveAttribute("aria-pressed", "false");
    await issueOverlay.click();
    await expect(issueOverlay).toHaveAttribute("aria-pressed", "true");
    await expect(issueOverlay).toHaveCSS("border-style", "solid");
    await expect(
      dialog.locator("p[aria-live='polite']").filter({ hasText: "Selected:" }),
    ).toContainText("certificate · issue date");
    await expect(
      dialog.getByRole("button", {
        name: "qualification · award: Doctor of Philosophy, page 1",
      }),
    ).toHaveAttribute("aria-pressed", "false");
  });
});

// ---------------------------------------------------------------------------
// Step 5: extraction verification validates and reports the missing handler
// ---------------------------------------------------------------------------

test.describe("step 5: human verification of a flagged extraction", () => {
  test("requires explicit decisions and reasons, accepts a corrected value and sends nothing", async ({
    page,
  }) => {
    const writes = trackWrites(page);
    const dialog = await openFlaggedExtraction(page);

    const issue = fieldItem(page, dialog, "certificate · issue date");
    const birthDate = fieldItem(page, dialog, "staff · date of birth");
    const lowConfidence = fieldItem(page, dialog, "qualification · year");

    await expect(dialog.getByText("0 of 2 required decisions made")).toBeVisible();
    await expect(issue.getByRole("button", { name: "Accept as extracted" })).toBeDisabled();
    await expect(issue.getByRole("button", { name: "Accept as extracted" })).toHaveAttribute(
      "title",
      "A mismatch or unreadable field needs an explicit value or rejection.",
    );
    await expect(birthDate.getByRole("button", { name: "Accept as extracted" })).toBeDisabled();
    await expect(
      lowConfidence.getByRole("button", { name: "Accept as extracted" }),
    ).toBeEnabled();

    const verify = dialog.getByRole("button", { name: "Verify extraction", exact: true });
    await verify.click();
    await expect(
      dialog.getByText(
        "Record a reason of at least 8 characters. It is stored in the audit event verbatim.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      dialog.getByText("This field cannot be accepted as extracted. Correct it or reject it.", {
        exact: true,
      }),
    ).toHaveCount(2);
    await expect(dialog.getByText("Verification not recorded", { exact: true })).toHaveCount(0);

    await issue.getByRole("button", { name: "Correct", exact: true }).click();
    await birthDate.getByRole("button", { name: "Reject", exact: true }).click();
    await expect(dialog.getByText("2 of 2 required decisions made")).toBeVisible();
    await expect(dialog.getByText("2 overrides will be recorded.", { exact: true })).toBeVisible();
    // Changing the decision clears that field's stale submit errors at once.
    await expect(
      dialog.getByText("This field cannot be accepted as extracted. Correct it or reject it.", {
        exact: true,
      }),
    ).toHaveCount(0);

    const issueValue = issue.getByLabel("Correct value for certificate · issue date");
    const issueReason = issue.getByLabel("Reason for this decision");
    const birthReason = birthDate.getByLabel("Reason for this decision");
    const topReason = dialog.getByLabel("Reason for verifying this extraction");

    await expect(issueValue).toHaveAttribute("type", "date");
    await expect(issueValue).toHaveValue("");
    await topReason.fill("Compared with the synthetic certificate and staff record.");
    await expect(
      dialog.getByText(
        "Record a reason of at least 8 characters. It is stored in the audit event verbatim.",
        { exact: true },
      ),
    ).toHaveCount(0);
    await expect(topReason).not.toHaveAttribute("aria-invalid", "true");

    await verify.click();
    await expect(
      dialog.getByText(
        "Enter the correct value, or choose Reject if the document carries no usable value.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      dialog.getByText("Explain this decision in at least 4 characters.", { exact: true }),
    ).toHaveCount(2);

    await issueValue.fill("2018-11-14");
    await expect(
      dialog.getByText(
        "Enter the correct value, or choose Reject if the document carries no usable value.",
        { exact: true },
      ),
    ).toHaveCount(0);
    await expect(issueValue).not.toHaveAttribute("aria-invalid", "true");
    await issueReason.fill("x");
    await expect(
      dialog.getByText("Explain this decision in at least 4 characters.", { exact: true }),
    ).toHaveCount(1);
    await birthReason.fill("Date of birth is not legible on the certificate.");
    await expect(
      dialog.getByText("Explain this decision in at least 4 characters.", { exact: true }),
    ).toHaveCount(0);

    await verify.click();
    await expect(
      dialog.getByText("Explain this decision in at least 4 characters.", { exact: true }),
    ).toHaveCount(1);
    await expect(dialog.getByText("Verification not recorded", { exact: true })).toHaveCount(0);

    await issueReason.fill("Certificate year was misread as 2019.");
    await expect(
      dialog.getByText("Explain this decision in at least 4 characters.", { exact: true }),
    ).toHaveCount(0);
    await verify.click();
    await expect(dialog.getByText("Verification not recorded", { exact: true })).toBeVisible();
    await expect(
      dialog.getByText(
        /The form validated and nothing was sent\. Verifying an extraction needs the Backend agent's verify_document_extraction RPC wrapper\. The model values are unchanged and no audit event was appended\./,
      ),
    ).toBeVisible();
    await expect(issue.getByText("2019-11-14", { exact: true })).toBeVisible();
    await expect(issueValue).toHaveValue("2018-11-14");
    await expect(birthDate.getByText("No value extracted", { exact: true })).toBeVisible();

    await verify.click();
    await expect(
      dialog.getByText(
        /The form validated and nothing was sent\. Verifying an extraction needs the Backend agent's verify_document_extraction RPC wrapper/,
      ),
    ).toHaveCount(1);
    expect(writes, "verification without a handler must not issue a write request").toEqual([]);
  });

  test("already-verified extraction opens read-only with the human override shown as None", async ({
    page,
  }) => {
    const writes = trackWrites(page);
    await page.goto("/extractions");
    await page
      .getByRole("button", { name: "View extraction for msc-certificate-2021.pdf" })
      .click();
    const dialog = page.getByRole("dialog", { name: "msc-certificate-2021.pdf" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Extraction already verified", { exact: true })).toBeVisible();
    await expect(dialog.getByText(/Verified by Grace Adeyemi on /)).toBeVisible();
    await expect(dialog.getByText("Valid", { exact: true })).toHaveCount(4);
    await expect(dialog.getByText("Human override", { exact: true })).toHaveCount(4);
    await expect(dialog.getByText("None", { exact: true })).toHaveCount(4);
    await expect(dialog.getByRole("button", { name: "Verify extraction" })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Accept as extracted" })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(writes, "viewing a verified extraction must not issue a write request").toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Step 6: approval eligibility, decision validation and no-handler outcomes
// ---------------------------------------------------------------------------

test.describe("step 6: promotion approval", () => {
  test("applications list filters by status and search and clears to the full set", async ({
    page,
  }) => {
    await page.goto("/applications");
    await expect(
      page.getByRole("heading", { name: "Promotion Applications", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("4 applications", { exact: true })).toBeVisible();
    await expect(page.getByText("3 awaiting decision", { exact: true })).toBeVisible();

    const rows = page.locator("tbody tr");
    const statusFilter = page.getByLabel("Filter by application status");
    const search = page.getByLabel("Search promotion applications");
    const counter = page.locator("p[aria-live='polite'] span[aria-hidden='true']");

    await expect(rows).toHaveCount(4);
    await expect(counter).toHaveText("4 of 4 applications");

    await statusFilter.selectOption({ label: "Submitted" });
    await expect(rows).toHaveCount(3);
    await expect(counter).toHaveText("3 of 4 applications");
    await expect(rows.filter({ hasText: "APP-2026-014" })).toHaveCount(1);
    await expect(rows.filter({ hasText: "APP-2026-009" })).toHaveCount(1);
    await expect(rows.filter({ hasText: "APP-2026-018" })).toHaveCount(1);
    await expect(rows.filter({ hasText: "APP-2026-002" })).toHaveCount(0);

    await statusFilter.selectOption({ label: "Approved" });
    await expect(rows).toHaveCount(1);
    await expect(counter).toHaveText("1 of 4 applications");
    await expect(rows).toContainText("APP-2026-002");
    await expect(rows).toContainText("Tunde Bakare");

    await search.fill("Chiamaka");
    await expect(rows).toHaveCount(0);
    await expect(
      page.getByText("No application matches these filters", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await expect(rows).toHaveCount(4);
    await expect(statusFilter).toHaveValue("all");
    await expect(search).toHaveValue("");
    await expect(counter).toHaveText("4 of 4 applications");

    await search.fill("APP-2026-018");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Halima Suleiman");
    await search.fill("");
    await expect(rows).toHaveCount(4);
  });

  test("flagged and outstanding evidence disable approval with the recorded reason", async ({
    page,
  }) => {
    await page.goto("/applications/a1000000-0000-4000-8000-000000000001");
    await expect(page.getByRole("heading", { name: "Chiamaka Eze", exact: true })).toBeVisible();
    await expect(page.getByText("Needs review", { exact: true })).toBeVisible();
    await expect(page.getByText("Approval is blocked", { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        "The extraction for this application is still flagged: at least one field needs a human decision. The approval function will reject the request until the extraction is verified.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve promotion" })).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Return for correction" }),
    ).toBeEnabled();
    const queueLink = page.getByRole("link", { name: "Open the extraction queue" });
    await expect(queueLink).toHaveAttribute("href", "/extractions");
    await expect(page.getByRole("heading", { name: "Activity", exact: true })).toBeVisible();
    await expect(
      page.getByText("Extraction flagged for a human decision", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("phd-certificate-2019.pdf", { exact: true }).first()).toBeVisible();
    await expect(
      page.getByText("2 fields need an explicit decision", { exact: false }).first(),
    ).toBeVisible();

    await page.goto("/applications/a1000000-0000-4000-8000-000000000002");
    await expect(page.getByRole("heading", { name: "Ngozi Umeh", exact: true })).toBeVisible();
    await expect(page.getByText("Evidence outstanding", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Approval is blocked", { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        "Evidence is outstanding. A required document is missing or has not been verified, and the approval function will reject the request until it is supplied.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve promotion" })).toBeDisabled();
    await expect(page.getByRole("link", { name: "Open the extraction queue" })).toHaveCount(0);
  });

  test("approval dialog validates the comment and reports the missing decision handler", async ({
    page,
  }) => {
    const writes = trackWrites(page);
    await page.goto("/applications/a1000000-0000-4000-8000-000000000004");
    await expect(page.getByRole("heading", { name: "Halima Suleiman", exact: true })).toBeVisible();
    await expect(page.getByText("synthetic-demo-2026.1", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Evidence complete", { exact: true }).first()).toBeVisible();

    const approve = page.getByRole("button", { name: "Approve promotion" });
    await expect(approve).toBeEnabled();
    await expect(page.getByText("Approval is blocked", { exact: true })).toHaveCount(0);
    await approve.click();

    const dialog = page.getByRole("dialog", { name: "Approve APP-2026-018?" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Terminal decision", { exact: true })).toBeVisible();
    await expect(dialog.getByText("application.approved", { exact: true })).toBeVisible();

    const comment = dialog.getByLabel("Decision comment");
    const submitApproval = dialog.getByRole("button", { name: "Approve application" });
    await submitApproval.click();
    await expect(
      dialog.getByText(
        "Write at least 8 characters. The comment is stored on the decision record and in the audit event.",
        { exact: true },
      ),
    ).toBeVisible();
    await comment.fill("short");
    await submitApproval.click();
    await expect(
      dialog.getByText(
        "Write at least 8 characters. The comment is stored on the decision record and in the audit event.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(dialog).toBeVisible();

    await expect(comment).toHaveAttribute("aria-invalid", "true");
    await comment.fill("Certificate and appointment evidence verified against the record.");
    await expect(
      dialog.getByText(
        "Write at least 8 characters. The comment is stored on the decision record and in the audit event.",
        { exact: true },
      ),
    ).toHaveCount(0);
    await expect(comment).not.toHaveAttribute("aria-invalid", "true");

    await submitApproval.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Decision not recorded", { exact: true })).toBeVisible();
    await expect(
      dialog.getByText(
        /Nothing was written\. Recording the approval decision needs the Backend agent's decision handler/,
      ),
    ).toBeVisible();
    await expect(dialog.getByText(/Nothing was written\./)).toHaveCount(1);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();

    await expect(page.getByText("Decision not recorded", { exact: true })).toBeVisible();
    await expect(page.getByText(/Nothing was written\./)).toBeVisible();
    await expect(
      page.getByText(/Recording the approval decision needs the Backend agent's decision handler/),
    ).toBeVisible();
    await expect(page.getByText("Submitted", { exact: true }).first()).toBeVisible();
    await expect(approve).toBeEnabled();
    expect(writes, "approval without a handler must not issue a write request").toEqual([]);
  });

  test("return-for-correction validates its comment and reports the missing decision handler", async ({
    page,
  }) => {
    const writes = trackWrites(page);
    await page.goto("/applications/a1000000-0000-4000-8000-000000000004");
    const toggle = page.getByRole("button", { name: "Return for correction" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");

    const reason = page.getByLabel("Reason for returning");
    const recordReturn = page.getByRole("button", { name: "Record return", exact: true });
    await recordReturn.click();
    await expect(
      page.getByText(
        "Write at least 8 characters. The applicant sees this comment, and it is stored on the decision record.",
        { exact: true },
      ),
    ).toHaveCount(1);
    await expect(reason).toHaveAttribute("aria-invalid", "true");

    // The return error must not leak into the approval dialog's separate field.
    await page.getByRole("button", { name: "Approve promotion" }).click();
    const approvalDialog = page.getByRole("dialog", { name: "Approve APP-2026-018?" });
    await expect(approvalDialog).toBeVisible();
    await expect(approvalDialog.getByLabel("Decision comment")).not.toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(
      approvalDialog.getByText(
        "Write at least 8 characters. The applicant sees this comment, and it is stored on the decision record.",
        { exact: true },
      ),
    ).toHaveCount(0);
    await approvalDialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(approvalDialog).toBeHidden();

    await reason.fill("Attach the corrected certificate and re-check the award year.");
    await expect(
      page.getByText(
        "Write at least 8 characters. The applicant sees this comment, and it is stored on the decision record.",
        { exact: true },
      ),
    ).toHaveCount(0);
    await expect(reason).not.toHaveAttribute("aria-invalid", "true");
    await recordReturn.click();
    await expect(page.getByText("Decision not recorded", { exact: true })).toBeVisible();
    await expect(
      page.getByText(/Nothing was written\. Recording the return decision needs the Backend agent's decision handler/),
    ).toBeVisible();
    await expect(reason).toBeVisible();
    await expect(reason).toHaveValue("Attach the corrected certificate and re-check the award year.");

    await recordReturn.click();
    await expect(page.getByText("Decision not recorded", { exact: true })).toHaveCount(1);
    expect(writes, "returning an application without a handler must not issue a write request").toEqual([]);
  });

  test("approved application is terminal and keeps its pinned policy version and comment", async ({
    page,
  }) => {
    await page.goto("/applications/a1000000-0000-4000-8000-000000000003");
    await expect(page.getByRole("heading", { name: "Tunde Bakare", exact: true })).toBeVisible();
    await expect(page.getByText("Approved", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("synthetic-demo-2026.1", { exact: true }).first()).toBeVisible();
    await expect(
      page.getByText("Approved. Extracted evidence verified with no overrides.", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Recorded", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve promotion" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Return for correction" })).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------
// Step 7: tamper-evident audit log
// ---------------------------------------------------------------------------

test.describe("step 7: tamper-evident audit log", () => {
  test("lists a contiguous chain, exposes stored/recomputed hashes and links each event", async ({
    page,
  }) => {
    await page.goto("/audit");
    await expect(
      page.getByRole("heading", { name: "Tamper-Evident Audit Log", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("8 events", { exact: true })).toBeVisible();
    await expect(page.getByText(/All 8 events form one intact chain/)).toBeVisible();
    await expect(page.getByText(/never recomputes a hash/)).toBeVisible();
    await expect(page.getByText("UPDATE", { exact: true })).toBeVisible();
    await expect(page.getByText("DELETE", { exact: true })).toBeVisible();

    const sequenceCells = page.locator("tbody th[scope='row']");
    await expect(sequenceCells).toHaveCount(8);
    expect(await sequenceCells.allTextContents()).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
    ]);

    const hashButtons = page.locator("tbody button[aria-expanded]");
    await expect(hashButtons).toHaveCount(8);
    await expect(hashButtons.getByText("Verified", { exact: true })).toHaveCount(8);
    await expect(hashButtons.getByText("Broken", { exact: true })).toHaveCount(0);

    const titles = await hashButtons.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("title") ?? ""),
    );
    const parsed = titles.map((title) => parseHashTooltip(title));
    expect(new Set(parsed.map((entry) => entry.stored)).size).toBe(8);
    for (const entry of parsed) {
      expect(entry.recomputed).toBe(entry.stored);
    }

    const firstButton = hashButtons.nth(0);
    const secondButton = hashButtons.nth(1);
    const firstDetailId = await firstButton.getAttribute("aria-controls");
    if (!firstDetailId) throw new Error("First audit hash button has no aria-controls");
    const firstDetail = page.locator(`tr#${firstDetailId}`);
    await expect(firstDetail).toBeHidden();

    await firstButton.click();
    await expect(firstButton).toHaveAttribute("aria-expanded", "true");
    await expect(firstDetail).toBeVisible();
    const firstValues = firstDetail.locator("dd");
    await expect(firstValues.nth(0)).toHaveText(parsed[0]!.stored);
    await expect(firstValues.nth(1)).toHaveText(parsed[0]!.recomputed);
    await expect(firstValues.nth(2)).toHaveText("0".repeat(64));
    await expect(firstDetail).toContainText("Stored hash");
    await expect(firstDetail).toContainText("Recomputed by Postgres");
    await expect(firstDetail).toContainText("Previous hash");
    await expect(firstDetail).toContainText("prev_hash equals the hash of the preceding event.");
    await expect(firstDetail).toContainText("No gap before seq 1.");
    await expect(firstDetail).toContainText('"reference": "APP-2026-002"');
    await expect(firstDetail).toContainText('"policy_version": "synthetic-demo-2026.1"');

    const secondDetailId = await secondButton.getAttribute("aria-controls");
    if (!secondDetailId) throw new Error("Second audit hash button has no aria-controls");
    const secondDetail = page.locator(`tr#${secondDetailId}`);
    await secondButton.click();
    await expect(secondButton).toHaveAttribute("aria-expanded", "true");
    await expect(secondDetail).toBeVisible();
    const secondValues = secondDetail.locator("dd");
    await expect(secondValues.nth(0)).toHaveText(parsed[1]!.stored);
    await expect(secondValues.nth(1)).toHaveText(parsed[1]!.recomputed);
    await expect(secondValues.nth(2)).toHaveText(parsed[0]!.stored);
    await expect(secondDetail).toContainText("No gap before seq 2.");
    await expect(secondDetail).toContainText('"filename": "phd-certificate-2017.pdf"');
    await expect(secondDetail).toContainText('"mime": "application/pdf"');

    await firstButton.click();
    await expect(firstButton).toHaveAttribute("aria-expanded", "false");
    await expect(firstDetail).toBeHidden();
    await expect(secondDetail).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Step 8: theme persistence, state retention and contrast
// ---------------------------------------------------------------------------

test.describe("step 8: theme toggle", () => {
  test("persists dark mode across reload without losing a half-filled form or scroll position", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.goto("/applications/new");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

    const lightState = await readThemeState(page);
    expect(lightState.mode).toBe("light");
    expectThemeContrast(lightState);

    const staffSelect = page.getByLabel("Staff member", { exact: true });
    await staffSelect.selectOption({ value: CHIAMAKA_ID });
    await page.locator("input[type='file']").setInputFiles({
      name: "phd-certificate-2019.pdf",
      mimeType: "application/pdf",
      buffer: SYNTHETIC_PDF,
    });
    await expect(page.getByText("phd-certificate-2019.pdf", { exact: true })).toBeVisible();
    const declaration = page.getByRole("checkbox");
    await expect(declaration).not.toBeChecked();

    await page.getByRole("button", { name: "Submit application", exact: true }).scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect
      .poll(async () => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(100);
    const scrollBefore = await page.evaluate(() => window.scrollY);
    await page.evaluate(() => {
      (window as unknown as { themeMarker?: string }).themeMarker = "preserved";
    });

    const themeGroup = page.getByRole("group", { name: "Colour theme" });
    const lightButton = themeGroup.getByRole("button", { name: "Light", exact: true });
    const darkButton = themeGroup.getByRole("button", { name: "Dark", exact: true });
    await expect(lightButton).toHaveAttribute("aria-pressed", "true");
    await expect(darkButton).toHaveAttribute("aria-pressed", "false");

    const requests = trackRequests(page);
    const navigations: string[] = [];
    const documentLoads: string[] = [];
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) navigations.push(frame.url());
    });
    page.on("load", () => {
      documentLoads.push(page.url());
    });
    requests.length = 0;

    await darkButton.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(darkButton).toHaveAttribute("aria-pressed", "true");
    await expect(lightButton).toHaveAttribute("aria-pressed", "false");
    await expect(themeGroup.locator("[aria-live='polite']")).toHaveText("Theme set to dark.");

    await expect
      .poll(async () => {
        const cookies = await page.context().cookies();
        return cookies.find((cookie) => cookie.name === "theme")?.value ?? null;
      })
      .toBe("dark");

    const themeCookie = (await page.context().cookies()).find(
      (cookie) => cookie.name === "theme",
    );
    expect(themeCookie).toBeTruthy();
    expect(themeCookie!.path).toBe("/");
    expect(themeCookie!.httpOnly).toBe(true);
    expect(themeCookie!.sameSite).toBe("Lax");
    expect(themeCookie!.secure).toBe(true);
    expect(themeCookie!.value).toBe("dark");

    const darkState = await readThemeState(page);
    expect(darkState.mode).toBe("dark");
    expectThemeContrast(darkState);

    expect(requests, "the theme toggle must issue only its save action POST, with no refetch").toEqual([
      "POST /applications/new",
    ]);
    // Next.js syncs the Server Action result with a same-document history
    // update, which Playwright reports as framenavigated to the same URL.
    // A reload or route change would fire load and/or issue a document GET,
    // both of which are forbidden here.
    expect(documentLoads, "the theme toggle must not reload the document").toEqual([]);
    expect(
      navigations.filter((url) => url !== `${BASE_URL}/applications/new`),
      "the theme toggle must not navigate away from the form",
    ).toEqual([]);
    expect(await staffSelect.inputValue()).toBe(CHIAMAKA_ID);
    expect(await declaration.isChecked()).toBe(false);
    await expect(page.getByText("phd-certificate-2019.pdf", { exact: true })).toBeVisible();
    const scrollAfter = await page.evaluate(() => window.scrollY);
    expect(Math.abs(scrollAfter - scrollBefore)).toBeLessThanOrEqual(2);
    expect(
      await page.evaluate(
        () => (window as unknown as { themeMarker?: string }).themeMarker,
      ),
    ).toBe("preserved");

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const reloadGroup = page.getByRole("group", { name: "Colour theme" });
    await expect(reloadGroup.getByRole("button", { name: "Dark", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const darkReloadState = await readThemeState(page);
    expect(darkReloadState.mode).toBe("dark");
    expectThemeContrast(darkReloadState);

    const serverHtml = await page.context().request.get(`${BASE_URL}/applications/new`);
    expect(serverHtml.ok()).toBeTruthy();
    const html = await serverHtml.text();
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain(':root[data-theme="dark"]');

    await reloadGroup.getByRole("button", { name: "Light", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect
      .poll(async () => {
        const cookies = await page.context().cookies();
        return cookies.find((cookie) => cookie.name === "theme")?.value ?? null;
      })
      .toBe("light");
    const lightReloadState = await readThemeState(page);
    expect(lightReloadState.mode).toBe("light");
    expectThemeContrast(lightReloadState);
  });

  test("rolls back the visual theme and keeps form values when saving fails", async ({ page }) => {
    allowExpectedConsoleError(
      page,
      /^console\.error: Failed to load resource: the server responded with a status of 500 \(Internal Server Error\) \[http:\/\/127\.0\.0\.1:3123\/applications\/new\]$/,
    );
    await page.goto("/applications/new");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

    const staffSelect = page.getByLabel("Staff member", { exact: true });
    await staffSelect.selectOption({ value: CHIAMAKA_ID });
    await page.locator("input[type='file']").setInputFiles({
      name: "phd-certificate-2019.pdf",
      mimeType: "application/pdf",
      buffer: SYNTHETIC_PDF,
    });
    await page.evaluate(() => {
      (window as unknown as { themeMarker?: string }).themeMarker = "preserved";
    });

    await page.route("**/*", async (route) => {
      const request = route.request();
      if (request.method() === "POST" && request.headers()["next-action"]) {
        await route.fulfill({
          status: 500,
          contentType: "text/plain",
          body: "simulated theme persistence failure",
        });
        return;
      }
      await route.continue();
    });

    const themeGroup = page.getByRole("group", { name: "Colour theme" });
    const lightButton = themeGroup.getByRole("button", { name: "Light", exact: true });
    const darkButton = themeGroup.getByRole("button", { name: "Dark", exact: true });
    await darkButton.click();

    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(lightButton).toHaveAttribute("aria-pressed", "true");
    await expect(darkButton).toHaveAttribute("aria-pressed", "false");
    await expect(themeGroup.locator("[aria-live='polite']")).toHaveText(
      "That choice could not be saved. It is back to the previous theme and will not persist after a reload.",
    );
    const cookies = await page.context().cookies();
    expect(cookies.find((cookie) => cookie.name === "theme")?.value ?? null).not.toBe("dark");
    expect(await staffSelect.inputValue()).toBe(CHIAMAKA_ID);
    await expect(page.getByText("phd-certificate-2019.pdf", { exact: true })).toBeVisible();
    expect(
      await page.evaluate(
        () => (window as unknown as { themeMarker?: string }).themeMarker,
      ),
    ).toBe("preserved");
  });
});
