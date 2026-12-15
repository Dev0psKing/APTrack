/**
 * APTrack database schema (Drizzle ORM 0.45.4).
 *
 * Source of truth for deployed objects is the hand-written SQL under
 * `supabase/migrations/**` (ADR-001: RLS policies, grants, triggers and
 * functions are SQL, not generated from TypeScript). This file mirrors the
 * table, sequence and view shapes for typing and tooling, and is never imported
 * by a request path.
 *
 * Tenant isolation lives in RLS and is not represented here. The Drizzle `db`
 * instance is a tooling-only connection guarded against accidental request
 * runtime use; see the bottom of this file.
 */

import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSequence,
  pgTable,
  pgView,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

// ---------------------------------------------------------------------------
// Sequence
// ---------------------------------------------------------------------------

export const promotionApplicationReferenceSeq = pgSequence(
  "promotion_application_reference_seq",
  { startWith: 1, increment: 1 },
);

// ---------------------------------------------------------------------------
// Tenancy foundation (20261215_120000_tenancy_foundation.sql)
// ---------------------------------------------------------------------------

export const institutions = pgTable(
  "institutions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    brand: jsonb("brand").notNull().default(sql`'{}'::jsonb`),
    themeDefault: text("theme_default", { enum: ["light", "dark"] })
      .notNull()
      .default("light"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("institutions_slug_unique").on(t.slug),
    check(
      "institutions_slug_format",
      sql.raw("slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'"),
    ),
    check("institutions_name_not_blank", sql.raw("length(btrim(name)) > 0")),
    check(
      "institutions_theme_default_check",
      sql.raw("theme_default in ('light', 'dark')"),
    ),
    check(
      "institutions_brand_shape",
      sql.raw(
        "jsonb_typeof(brand) = 'object' and (not (brand ? 'primary') or brand ->> 'primary' ~ '^#[0-9A-Fa-f]{6}$') and (not (brand ? 'preset') or brand -> 'preset' = 'null'::jsonb or jsonb_typeof(brand -> 'preset') = 'string')",
      ),
    ),
  ],
);

export const departments = pgTable(
  "departments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    institutionId: uuid("institution_id").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "departments_institution_id_fkey",
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
    }).onDelete("restrict"),
    unique("departments_id_institution_unique").on(t.id, t.institutionId),
    unique("departments_code_unique").on(t.institutionId, t.code),
    check("departments_code_format", sql.raw("code ~ '^[A-Z0-9][A-Z0-9-]{1,15}$'")),
    check("departments_name_not_blank", sql.raw("length(btrim(name)) > 0")),
    index("departments_institution_idx").on(t.institutionId),
  ],
);

export const userRoles = pgTable(
  "user_roles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    institutionId: uuid("institution_id").notNull(),
    userId: uuid("user_id").notNull(),
    departmentId: uuid("department_id"),
    role: text("role", { enum: ["faculty", "hod", "central_admin"] }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // user_id references auth.users(id) ON DELETE CASCADE in the migration.
    foreignKey({
      name: "user_roles_institution_id_fkey",
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "user_roles_department_fk",
      columns: [t.departmentId, t.institutionId],
      foreignColumns: [departments.id, departments.institutionId],
    }),
    unique("user_roles_user_unique").on(t.userId),
    check(
      "user_roles_role_check",
      sql.raw("role in ('faculty', 'hod', 'central_admin')"),
    ),
    check(
      "user_roles_hod_requires_department",
      sql.raw("role <> 'hod' or department_id is not null"),
    ),
    index("user_roles_institution_idx").on(t.institutionId, t.role),
    index("user_roles_department_idx").on(t.departmentId),
  ],
);

// ---------------------------------------------------------------------------
// Staff domain (20261215_120200_staff_domain.sql)
// ---------------------------------------------------------------------------

export const staffRecords = pgTable(
  "staff_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    institutionId: uuid("institution_id").notNull(),
    departmentId: uuid("department_id").notNull(),
    userId: uuid("user_id").notNull(),
    staffNumber: text("staff_number").notNull(),
    fullName: text("full_name").notNull(),
    email: text("email").notNull(),
    phone: text("phone"),
    office: text("office"),
    bio: text("bio"),
    photoUrl: text("photo_url"),
    currentRank: text("current_rank", { enum: ["Lecturer", "Senior Lecturer"] })
      .notNull()
      .default("Lecturer"),
    appointmentStartDate: date("appointment_start_date").notNull(),
    endDate: date("end_date"),
    status: text("status", {
      enum: ["active", "on_leave", "retired", "terminated"],
    })
      .notNull()
      .default("active"),
    supervisorId: uuid("supervisor_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // user_id references auth.users(id) ON DELETE RESTRICT in the migration.
    foreignKey({
      name: "staff_records_institution_id_fkey",
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "staff_records_department_fk",
      columns: [t.departmentId, t.institutionId],
      foreignColumns: [departments.id, departments.institutionId],
    }),
    foreignKey({
      name: "staff_records_supervisor_fk",
      columns: [t.supervisorId, t.institutionId],
      foreignColumns: [t.id, t.institutionId],
    }),
    unique("staff_records_id_institution_unique").on(t.id, t.institutionId),
    unique("staff_records_staff_number_unique").on(t.institutionId, t.staffNumber),
    unique("staff_records_user_unique").on(t.userId),
    check("staff_records_staff_number_not_blank", sql.raw("length(btrim(staff_number)) > 0")),
    check("staff_records_full_name_not_blank", sql.raw("length(btrim(full_name)) > 0")),
    check("staff_records_email_not_blank", sql.raw("length(btrim(email)) > 0")),
    check(
      "staff_records_rank_check",
      sql.raw("current_rank in ('Lecturer', 'Senior Lecturer')"),
    ),
    check(
      "staff_records_end_after_start",
      sql.raw("end_date is null or end_date >= appointment_start_date"),
    ),
    check(
      "staff_records_status_check",
      sql.raw("status in ('active', 'on_leave', 'retired', 'terminated')"),
    ),
    check(
      "staff_records_supervisor_not_self",
      sql.raw("supervisor_id is null or supervisor_id <> id"),
    ),
    index("staff_records_institution_idx").on(t.institutionId),
    index("staff_records_department_idx").on(t.departmentId),
    index("staff_records_supervisor_idx").on(t.supervisorId),
  ],
);

export const staffQualifications = pgTable(
  "staff_qualifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    institutionId: uuid("institution_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    award: text("award").notNull(),
    institutionName: text("institution_name").notNull(),
    year: integer("year").notNull(),
    verified: boolean("verified").notNull().default(false),
    verifiedBy: uuid("verified_by"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // verified_by references auth.users(id) ON DELETE RESTRICT in the migration.
    foreignKey({
      name: "staff_qualifications_institution_id_fkey",
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "staff_qualifications_staff_fk",
      columns: [t.staffId, t.institutionId],
      foreignColumns: [staffRecords.id, staffRecords.institutionId],
    }),
    unique("staff_qualifications_id_institution_unique").on(t.id, t.institutionId),
    check("staff_qualifications_award_not_blank", sql.raw("length(btrim(award)) > 0")),
    check(
      "staff_qualifications_institution_not_blank",
      sql.raw("length(btrim(institution_name)) > 0"),
    ),
    check(
      "staff_qualifications_year_check",
      sql.raw("year >= 1950 and year <= 2100"),
    ),
    check(
      "staff_qualifications_verified_pair",
      sql.raw("(verified_by is null) = (verified_at is null)"),
    ),
    check(
      "staff_qualifications_verified_requires_actor",
      sql.raw("verified = (verified_by is not null)"),
    ),
    index("staff_qualifications_institution_idx").on(t.institutionId),
    index("staff_qualifications_staff_idx").on(t.staffId),
  ],
);

export const staffAppointments = pgTable(
  "staff_appointments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    institutionId: uuid("institution_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    rank: text("rank", { enum: ["Lecturer", "Senior Lecturer"] }).notNull(),
    startedOn: date("started_on").notNull(),
    endedOn: date("ended_on"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "staff_appointments_institution_id_fkey",
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "staff_appointments_staff_fk",
      columns: [t.staffId, t.institutionId],
      foreignColumns: [staffRecords.id, staffRecords.institutionId],
    }),
    unique("staff_appointments_id_institution_unique").on(t.id, t.institutionId),
    check(
      "staff_appointments_rank_check",
      sql.raw("rank in ('Lecturer', 'Senior Lecturer')"),
    ),
    check(
      "staff_appointments_period_check",
      sql.raw("ended_on is null or ended_on >= started_on"),
    ),
    index("staff_appointments_institution_idx").on(t.institutionId),
    index("staff_appointments_staff_idx").on(t.staffId),
  ],
);

// ---------------------------------------------------------------------------
// Policy versions (20261215_120300_policy_versions.sql)
// ---------------------------------------------------------------------------

export const policyVersions = pgTable(
  "policy_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    institutionId: uuid("institution_id").notNull(),
    version: text("version").notNull(),
    effectiveDate: date("effective_date").notNull(),
    rankTransition: text("rank_transition", {
      enum: ["lecturer_to_senior_lecturer"],
    }).notNull(),
    document: jsonb("document").notNull(),
    checksum: char("checksum", { length: 64 }).notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
  },
  (t) => [
    // created_by references auth.users(id) ON DELETE RESTRICT in the migration.
    foreignKey({
      name: "policy_versions_institution_id_fkey",
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
    }).onDelete("restrict"),
    unique("policy_versions_id_institution_unique").on(t.id, t.institutionId),
    unique("policy_versions_unique_version").on(t.institutionId, t.version),
    check(
      "policy_versions_version_format",
      sql.raw("version ~ '^[a-z0-9][a-z0-9._-]{0,63}$'"),
    ),
    check(
      "policy_versions_transition_check",
      sql.raw("rank_transition = 'lecturer_to_senior_lecturer'"),
    ),
    check("policy_versions_document_object", sql.raw("jsonb_typeof(document) = 'object'")),
    check(
      "policy_versions_document_version_matches",
      sql.raw("(document ->> 'policyVersion') = version"),
    ),
    check("policy_versions_checksum_hex", sql.raw("checksum ~ '^[0-9a-f]{64}$'")),
    index("policy_versions_institution_idx").on(t.institutionId),
    uniqueIndex("policy_versions_one_active_per_transition")
      .on(t.institutionId, t.rankTransition)
      .where(sql.raw("activated_at is not null")),
  ],
);

// ---------------------------------------------------------------------------
// Promotion applications (20261215_120400_promotion_applications.sql)
// ---------------------------------------------------------------------------

export const promotionApplications = pgTable(
  "promotion_applications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    institutionId: uuid("institution_id").notNull(),
    reference: text("reference")
      .notNull()
      .default(
        sql`'APP-' || extract(year from now())::int::text || '-' || lpad(nextval('public.promotion_application_reference_seq'::regclass)::text, 4, '0')`,
      ),
    staffId: uuid("staff_id").notNull(),
    policyVersionId: uuid("policy_version_id").notNull(),
    fromRank: text("from_rank", { enum: ["Lecturer", "Senior Lecturer"] })
      .notNull()
      .default("Lecturer"),
    toRank: text("to_rank", { enum: ["Lecturer", "Senior Lecturer"] })
      .notNull()
      .default("Senior Lecturer"),
    status: text("status", {
      enum: ["draft", "submitted", "approved", "returned"],
    })
      .notNull()
      .default("draft"),
    stage: text("stage", {
      enum: ["draft", "hod_review", "central_review"],
    })
      .notNull()
      .default("draft"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    decision: text("decision"),
    comment: text("comment"),
    data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
    decisionAt: timestamp("decision_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "promotion_applications_institution_id_fkey",
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "promotion_applications_staff_fk",
      columns: [t.staffId, t.institutionId],
      foreignColumns: [staffRecords.id, staffRecords.institutionId],
    }),
    foreignKey({
      name: "promotion_applications_policy_version_fk",
      columns: [t.policyVersionId, t.institutionId],
      foreignColumns: [policyVersions.id, policyVersions.institutionId],
    }),
    unique("promotion_applications_id_institution_unique").on(t.id, t.institutionId),
    unique("promotion_applications_reference_unique").on(t.institutionId, t.reference),
    check(
      "promotion_applications_reference_not_blank",
      sql.raw("length(btrim(reference)) > 0"),
    ),
    check(
      "promotion_applications_from_rank_check",
      sql.raw("from_rank in ('Lecturer', 'Senior Lecturer')"),
    ),
    check(
      "promotion_applications_to_rank_check",
      sql.raw("to_rank in ('Lecturer', 'Senior Lecturer')"),
    ),
    check(
      "promotion_applications_transition_check",
      sql.raw("from_rank = 'Lecturer' and to_rank = 'Senior Lecturer'"),
    ),
    check(
      "promotion_applications_status_check",
      sql.raw("status in ('draft', 'submitted', 'approved', 'returned')"),
    ),
    check(
      "promotion_applications_stage_check",
      sql.raw("stage in ('draft', 'hod_review', 'central_review')"),
    ),
    check(
      "promotion_applications_decision_not_blank",
      sql.raw("decision is null or length(btrim(decision)) > 0"),
    ),
    check(
      "promotion_applications_comment_not_blank",
      sql.raw("comment is null or length(btrim(comment)) > 0"),
    ),
    check(
      "promotion_applications_data_object",
      sql.raw("jsonb_typeof(data) = 'object'"),
    ),
    index("promotion_applications_institution_idx").on(t.institutionId, t.status, t.stage),
    index("promotion_applications_policy_version_idx").on(t.policyVersionId),
    index("promotion_applications_staff_idx").on(t.staffId),
    index("promotion_applications_submitted_idx").on(
      t.institutionId,
      t.submittedAt.desc().nullsLast(),
    ),
  ],
);

// ---------------------------------------------------------------------------
// Documents (20261215_120500_documents.sql)
// ---------------------------------------------------------------------------

export const documents = pgTable(
  "documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    institutionId: uuid("institution_id").notNull(),
    applicationId: uuid("application_id").notNull(),
    uploadedBy: uuid("uploaded_by").notNull(),
    objectPath: text("object_path").notNull(),
    originalFilename: text("original_filename").notNull(),
    mimeType: text("mime_type", {
      enum: ["application/pdf", "image/png", "image/jpeg"],
    }).notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    contentSha256: char("content_sha256", { length: 64 }).notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // uploaded_by references auth.users(id) ON DELETE RESTRICT in the migration.
    foreignKey({
      name: "documents_institution_id_fkey",
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "documents_application_fk",
      columns: [t.applicationId, t.institutionId],
      foreignColumns: [promotionApplications.id, promotionApplications.institutionId],
    }).onDelete("restrict"),
    unique("documents_id_institution_unique").on(t.id, t.institutionId),
    unique("documents_object_path_unique").on(t.objectPath),
    check("documents_object_path_not_blank", sql.raw("length(btrim(object_path)) > 0")),
    check(
      "documents_object_path_own_institution",
      sql.raw("object_path like (institution_id)::text || '/%'"),
    ),
    check(
      "documents_original_filename_not_blank",
      sql.raw("length(btrim(original_filename)) > 0"),
    ),
    check(
      "documents_mime_type_check",
      sql.raw("mime_type in ('application/pdf', 'image/png', 'image/jpeg')"),
    ),
    check(
      "documents_size_bytes_check",
      sql.raw("size_bytes > 0 and size_bytes <= 20971520"),
    ),
    check(
      "documents_content_sha256_hex",
      sql.raw("content_sha256 ~ '^[0-9a-f]{64}$'"),
    ),
    index("documents_institution_idx").on(t.institutionId),
    index("documents_application_idx")
      .on(t.institutionId, t.applicationId)
      .where(sql.raw("deleted_at is null")),
    index("documents_uploaded_by_idx").on(t.uploadedBy),
  ],
);

// ---------------------------------------------------------------------------
// AI extraction staging and cache (20261215_120600_extractions.sql)
// ---------------------------------------------------------------------------

export const documentExtractions = pgTable(
  "document_extractions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    institutionId: uuid("institution_id").notNull(),
    documentId: uuid("document_id").notNull(),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    extractedAt: timestamp("extracted_at", { withTimezone: true }).notNull().defaultNow(),
    status: text("status", {
      enum: ["processing", "verified", "flagged", "unreadable"],
    })
      .notNull()
      .default("processing"),
    fields: jsonb("fields").notNull().default(sql`'[]'::jsonb`),
    verifiedBy: uuid("verified_by"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
  },
  (t) => [
    // verified_by references auth.users(id) ON DELETE RESTRICT in the migration.
    foreignKey({
      name: "document_extractions_institution_id_fkey",
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "document_extractions_document_fk",
      columns: [t.documentId, t.institutionId],
      foreignColumns: [documents.id, documents.institutionId],
    }).onDelete("restrict"),
    unique("document_extractions_id_institution_unique").on(t.id, t.institutionId),
    check(
      "document_extractions_fields_is_array",
      sql.raw("jsonb_typeof(fields) = 'array'"),
    ),
    check("document_extractions_model_not_blank", sql.raw("length(btrim(model)) > 0")),
    check(
      "document_extractions_prompt_version_not_blank",
      sql.raw("length(btrim(prompt_version)) > 0"),
    ),
    check(
      "document_extractions_status_check",
      sql.raw("status in ('processing', 'verified', 'flagged', 'unreadable')"),
    ),
    check(
      "document_extractions_verified_pair",
      sql.raw("(verified_by is null) = (verified_at is null)"),
    ),
    check(
      "document_extractions_verified_requires_actor",
      sql.raw("status <> 'verified' or verified_by is not null"),
    ),
    index("document_extractions_queue_idx").on(
      t.institutionId,
      t.status,
      t.extractedAt.desc(),
    ),
    index("document_extractions_document_idx").on(t.documentId),
  ],
);

export const documentExtractionCache = pgTable(
  "document_extraction_cache",
  {
    institutionId: uuid("institution_id").notNull(),
    contentSha256: char("content_sha256", { length: 64 }).notNull(),
    promptVersion: text("prompt_version").notNull(),
    model: text("model").notNull(),
    documentType: text("document_type"),
    fields: jsonb("fields").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: "document_extraction_cache_pkey",
      columns: [t.institutionId, t.contentSha256, t.promptVersion],
    }),
    foreignKey({
      name: "document_extraction_cache_institution_id_fkey",
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
    }).onDelete("cascade"),
    check(
      "document_extraction_cache_sha256_hex",
      sql.raw("content_sha256 ~ '^[0-9a-f]{64}$'"),
    ),
  ],
);

// ---------------------------------------------------------------------------
// Tamper-evident audit log (20261215_120100_audit_chain.sql)
// ---------------------------------------------------------------------------

export const auditActionTypes = pgTable("audit_action_types", {
  action: text("action").primaryKey(),
  description: text("description").notNull(),
});

export const auditChainHeads = pgTable(
  "audit_chain_heads",
  {
    institutionId: uuid("institution_id").primaryKey(),
    lastSeq: bigint("last_seq", { mode: "number" }).notNull().default(0),
    lastHash: text("last_hash").notNull().default(sql`repeat('0', 64)`),
  },
  (t) => [
    foreignKey({
      name: "audit_chain_heads_institution_id_fkey",
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
    }).onDelete("restrict"),
  ],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    institutionId: uuid("institution_id").notNull(),
    seq: bigint("seq", { mode: "number" }).notNull(),
    prevHash: text("prev_hash").notNull(),
    hash: text("hash").notNull(),
    actorId: uuid("actor_id").notNull(),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    content: jsonb("content").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    // actor_id references auth.users(id) ON DELETE RESTRICT in the migration.
    foreignKey({
      name: "audit_events_institution_id_fkey",
      columns: [t.institutionId],
      foreignColumns: [institutions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "audit_events_action_fkey",
      columns: [t.action],
      foreignColumns: [auditActionTypes.action],
    }),
    unique("audit_events_seq_unique").on(t.institutionId, t.seq),
    check("audit_events_seq_positive", sql.raw("seq >= 1")),
    check("audit_events_prev_hash_len", sql.raw("length(prev_hash) = 64")),
    check("audit_events_hash_len", sql.raw("length(hash) = 64")),
    check("audit_events_prev_hash_hex", sql.raw("prev_hash ~ '^[0-9a-f]{64}$'")),
    check("audit_events_hash_hex", sql.raw("hash ~ '^[0-9a-f]{64}$'")),
    check(
      "audit_events_entity_type_not_blank",
      sql.raw("length(btrim(entity_type)) > 0"),
    ),
    index("audit_events_entity_idx").on(t.institutionId, t.entityType, t.entityId),
    index("audit_events_occurred_idx").on(t.institutionId, t.occurredAt.desc()),
  ],
);

// ---------------------------------------------------------------------------
// Views (defined by migrations; not generated from this file)
// ---------------------------------------------------------------------------
//
// Every view column is reported nullable by the catalog (a view column has no
// NOT NULL constraint), so none of the columns below are marked notNull. All
// three views are security_invoker and read-only.

export const institutionConfig = pgView("institution_config", {
  institutionId: uuid("institution_id"),
  brand: jsonb("brand"),
  themeDefault: text("theme_default", { enum: ["light", "dark"] }),
  departments: jsonb("departments"),
})
  .with({ securityInvoker: true })
  .existing();

export const auditChainVerification = pgView("audit_chain_verification", {
  institutionId: uuid("institution_id"),
  seq: bigint("seq", { mode: "number" }),
  id: uuid("id"),
  prevHash: text("prev_hash"),
  expectedPrevHash: text("expected_prev_hash"),
  expectedSeq: bigint("expected_seq", { mode: "number" }),
  storedHash: text("stored_hash"),
  recomputedHash: text("recomputed_hash"),
})
  .with({ securityInvoker: true })
  .existing();

export const auditChainValidity = pgView("audit_chain_validity", {
  institutionId: uuid("institution_id"),
  seq: bigint("seq", { mode: "number" }),
  hashOk: boolean("hash_ok"),
  linkOk: boolean("link_ok"),
  seqOk: boolean("seq_ok"),
})
  .with({ securityInvoker: true })
  .existing();

// ---------------------------------------------------------------------------
// Aggregate schema and tooling-only connection
// ---------------------------------------------------------------------------

export const schema = {
  promotionApplicationReferenceSeq,
  institutions,
  departments,
  userRoles,
  staffRecords,
  staffQualifications,
  staffAppointments,
  policyVersions,
  promotionApplications,
  documents,
  documentExtractions,
  documentExtractionCache,
  auditActionTypes,
  auditChainHeads,
  auditEvents,
  institutionConfig,
  auditChainVerification,
  auditChainValidity,
};

export type DatabaseSchema = typeof schema;

type Database = PostgresJsDatabase<DatabaseSchema>;

/**
 * Returns the tooling connection, creating it on first use.
 *
 * `db` is for `scripts/**`, `src/db/**` and `drizzle.config.ts` only
 * (ADR-001 decision 3). User-scoped request code uses the request-scoped
 * Supabase client so RLS always applies; the guards below are a backstop for
 * an accidental import, not the primary boundary (that is the CI check).
 */
function assertToolingRuntime(): void {
  if (typeof window !== "undefined") {
    throw new Error(
      "src/db/schema.ts: db is tooling-only and cannot be used in a browser context",
    );
  }
  if (process.env.NEXT_RUNTIME) {
    throw new Error(
      "src/db/schema.ts: db is tooling-only; request paths must use the Supabase client",
    );
  }
}

let toolingDb: Database | undefined;

function getToolingDb(): Database {
  if (toolingDb) return toolingDb;
  assertToolingRuntime();
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "src/db/schema.ts: DATABASE_URL must be set before using the tooling db connection",
    );
  }
  const client = postgres(url, { prepare: false, max: 1 });
  toolingDb = drizzle(client, { schema });
  return toolingDb;
}

/**
 * Lazy connection proxy. Importing this module (for table shapes, or for
 * drizzle-kit schema discovery) opens no socket and reads no environment
 * variable; the first property access creates the single-connection client.
 */
export const db: Database = new Proxy({} as Database, {
  get(_target, property) {
    const instance = getToolingDb();
    const value: unknown = Reflect.get(instance, property, instance);
    // `$client` is the postgres.js tagged-template function; it carries the
    // connection controls (`end`, `options`, ...) as own properties, so it must
    // not be rebound the way instance methods are.
    if (property === "$client") return value;
    return typeof value === "function" ? value.bind(instance) : value;
  },
  has(_target, property) {
    return property in getToolingDb();
  },
  ownKeys() {
    return Reflect.ownKeys(getToolingDb());
  },
  getOwnPropertyDescriptor(_target, property) {
    return Reflect.getOwnPropertyDescriptor(getToolingDb(), property);
  },
});
