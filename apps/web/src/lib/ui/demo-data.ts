/**
 * Synthetic demonstration data.
 *
 * This is not a data source. It exists so the screens can be built, reviewed
 * and demonstrated before the request-scoped readers land, and every page that
 * imports it carries a `TODO(backend)` marker naming the read that replaces it.
 *
 * Hard rules for this file:
 * - synthetic values only (invariant 5); the `.test` TLD and the `AUT/...`
 *   staff-number prefix make that unmistakable.
 * - no policy thresholds, scores or eligibility outcomes. Eligibility is
 *   decided by the versioned policy engine, never by fixture text.
 * - the closed vocabularies come from the contracts, not from convenience. An
 *   unknown audit action or field name is a type error.
 */

import type {
  ApplicationSummary,
  AuditChainSummary,
  AuditEventRow,
  ExtractionRecord,
  Session,
  StaffMember,
  TimelineEntry,
} from "@/lib/ui/view-types";

/**
 * The signed-in reader. Central Admin is the widest scope, so every surface is
 * reachable in the demo. The role is a prop, not a constant, in every component
 * that branches on it.
 */
export const DEMO_SESSION: Session = {
  user: {
    id: "9f1d6a1e-0000-4000-8000-000000000001",
    name: "Grace Adeyemi",
    email: "admin@a.test",
  },
  role: "central_admin",
  institution: {
    id: "a0000000-0000-4000-8000-000000000001",
    name: "Alheri University of Technology",
  },
  department: null,
};

export const DEMO_POLICY_VERSION = "synthetic-demo-2026.1";

export const DEMO_STAFF: StaffMember[] = [
  {
    id: "10000000-0000-4000-8000-000000000001",
    staffNumber: "AUT/CS/0194",
    fullName: "Chiamaka Eze",
    email: "c.eze@a.test",
    rank: "Lecturer",
    departmentName: "Computer Science",
    appointmentStartDate: "2019-09-02",
    status: "active",
    qualifications: [
      {
        id: "q-1001",
        award: "Master of Science, Computer Science",
        institution: "Alheri University of Technology",
        year: 2014,
        verified: true,
      },
      {
        id: "q-1002",
        award: "Doctor of Philosophy, Computer Science",
        institution: "Alheri University of Technology",
        year: 2018,
        verified: false,
      },
    ],
    publicationCount: 6,
    contact: {
      phone: "+234 000 000 0011",
      office: "Block B, Room 214",
      bio: "Synthetic record. Research interests are illustrative only.",
    },
  },
  {
    id: "10000000-0000-4000-8000-000000000002",
    staffNumber: "AUT/CS/0087",
    fullName: "Musa Bello",
    email: "m.bello@a.test",
    rank: "Senior Lecturer",
    departmentName: "Computer Science",
    appointmentStartDate: "2013-01-14",
    status: "active",
    qualifications: [
      {
        id: "q-1003",
        award: "Doctor of Philosophy, Software Engineering",
        institution: "Alheri University of Technology",
        year: 2011,
        verified: true,
      },
    ],
    publicationCount: 14,
    contact: {
      phone: "+234 000 000 0012",
      office: "Block B, Room 201",
      bio: "Synthetic record. Head of Department, Computer Science.",
    },
  },
  {
    id: "10000000-0000-4000-8000-000000000003",
    staffNumber: "AUT/CS/0061",
    fullName: "Ibrahim Danjuma",
    email: "i.danjuma@a.test",
    rank: "Senior Lecturer",
    departmentName: "Computer Science",
    appointmentStartDate: "2012-06-18",
    status: "active",
    qualifications: [
      {
        id: "q-1004",
        award: "Doctor of Philosophy, Information Systems",
        institution: "Alheri University of Technology",
        year: 2010,
        verified: true,
      },
    ],
    publicationCount: 9,
    contact: {
      phone: "+234 000 000 0013",
      office: "Block B, Room 208",
      bio: "Synthetic record.",
    },
  },
  {
    id: "10000000-0000-4000-8000-000000000004",
    staffNumber: "AUT/ME/0231",
    fullName: "Ngozi Umeh",
    email: "n.umeh@a.test",
    rank: "Lecturer",
    departmentName: "Mechanical Engineering",
    appointmentStartDate: "2020-03-09",
    status: "active",
    qualifications: [
      {
        id: "q-1005",
        award: "Master of Engineering, Thermofluids",
        institution: "Alheri University of Technology",
        year: 2021,
        verified: true,
      },
    ],
    publicationCount: 3,
    contact: {
      phone: "+234 000 000 0014",
      office: "Workshop 3, Room 108",
      bio: "Synthetic record.",
    },
  },
  {
    id: "10000000-0000-4000-8000-000000000005",
    staffNumber: "AUT/ME/0044",
    fullName: "Fatima Bello",
    email: "f.bello@a.test",
    rank: "Senior Lecturer",
    departmentName: "Mechanical Engineering",
    appointmentStartDate: "2011-10-03",
    status: "active",
    qualifications: [
      {
        id: "q-1006",
        award: "Doctor of Philosophy, Materials Engineering",
        institution: "Alheri University of Technology",
        year: 2009,
        verified: true,
      },
    ],
    publicationCount: 11,
    contact: {
      phone: "+234 000 000 0015",
      office: "Workshop 3, Room 102",
      bio: "Synthetic record.",
    },
  },
  {
    id: "10000000-0000-4000-8000-000000000006",
    staffNumber: "AUT/EC/0159",
    fullName: "Tunde Bakare",
    email: "t.bakare@a.test",
    rank: "Lecturer",
    departmentName: "Economics",
    appointmentStartDate: "2016-02-15",
    status: "active",
    qualifications: [
      {
        id: "q-1007",
        award: "Doctor of Philosophy, Development Economics",
        institution: "Alheri University of Technology",
        year: 2017,
        verified: true,
      },
    ],
    publicationCount: 8,
    contact: {
      phone: "+234 000 000 0016",
      office: "Block D, Room 011",
      bio: "Synthetic record.",
    },
  },
  {
    id: "10000000-0000-4000-8000-000000000007",
    staffNumber: "AUT/CS/0207",
    fullName: "Halima Suleiman",
    email: "h.suleiman@a.test",
    rank: "Lecturer",
    departmentName: "Computer Science",
    appointmentStartDate: "2018-11-05",
    status: "active",
    qualifications: [
      {
        id: "q-1008",
        award: "Master of Science, Software Engineering",
        institution: "Alheri University of Technology",
        year: 2013,
        verified: true,
      },
      {
        id: "q-1009",
        award: "Doctor of Philosophy, Computer Science",
        institution: "Alheri University of Technology",
        year: 2017,
        verified: true,
      },
    ],
    publicationCount: 7,
    contact: {
      phone: "+234 000 000 0017",
      office: "Block B, Room 219",
      bio: "Synthetic record.",
    },
  },
];

export const DEMO_APPLICATIONS: ApplicationSummary[] = [
  {
    id: "a1000000-0000-4000-8000-000000000001",
    reference: "APP-2026-014",
    staffId: "10000000-0000-4000-8000-000000000001",
    staffName: "Chiamaka Eze",
    departmentName: "Computer Science",
    fromRank: "Lecturer",
    toRank: "Senior Lecturer",
    policyVersion: DEMO_POLICY_VERSION,
    status: "submitted",
    stage: "central_review",
    submittedAt: "2026-11-28T10:31:00Z",
    decisionAt: null,
    decisionComment: null,
    evidenceStatus: "flagged",
    documentCount: 3,
  },
  {
    id: "a1000000-0000-4000-8000-000000000002",
    reference: "APP-2026-009",
    staffId: "10000000-0000-4000-8000-000000000004",
    staffName: "Ngozi Umeh",
    departmentName: "Mechanical Engineering",
    fromRank: "Lecturer",
    toRank: "Senior Lecturer",
    policyVersion: DEMO_POLICY_VERSION,
    status: "submitted",
    stage: "hod_review",
    submittedAt: "2026-12-02T08:40:00Z",
    decisionAt: null,
    decisionComment: null,
    evidenceStatus: "outstanding",
    documentCount: 1,
  },
  {
    id: "a1000000-0000-4000-8000-000000000003",
    reference: "APP-2026-002",
    staffId: "10000000-0000-4000-8000-000000000006",
    staffName: "Tunde Bakare",
    departmentName: "Economics",
    fromRank: "Lecturer",
    toRank: "Senior Lecturer",
    policyVersion: DEMO_POLICY_VERSION,
    status: "approved",
    stage: "central_review",
    submittedAt: "2026-10-02T09:58:00Z",
    decisionAt: "2026-10-14T14:02:00Z",
    decisionComment: "Approved. Extracted evidence verified with no overrides.",
    evidenceStatus: "complete",
    documentCount: 2,
  },
  {
    id: "a1000000-0000-4000-8000-000000000004",
    reference: "APP-2026-018",
    staffId: "10000000-0000-4000-8000-000000000007",
    staffName: "Halima Suleiman",
    departmentName: "Computer Science",
    fromRank: "Lecturer",
    toRank: "Senior Lecturer",
    policyVersion: DEMO_POLICY_VERSION,
    status: "submitted",
    stage: "central_review",
    submittedAt: "2026-12-08T11:15:00Z",
    decisionAt: null,
    decisionComment: null,
    evidenceStatus: "complete",
    documentCount: 2,
  },
];

/**
 * The flagged fixture from the acceptance slice: the certificate states an
 * issue date of 2019-11-14 while the profile records the qualification year as
 * 2018, so `certificate.issue_date` is a mismatch (rule M2).
 */
export const DEMO_EXTRACTIONS: ExtractionRecord[] = [
  {
    id: "e1000000-0000-4000-8000-000000000001",
    documentId: "d1000000-0000-4000-8000-000000000001",
    documentName: "phd-certificate-2019.pdf",
    documentType: "phd_certificate",
    applicationId: "a1000000-0000-4000-8000-000000000001",
    applicationReference: "APP-2026-014",
    staffName: "Chiamaka Eze",
    model: "fixture-extract-v1",
    promptVersion: "extract-v1",
    extractedAt: "2026-11-28T10:22:00Z",
    status: "flagged",
    verifiedAt: null,
    verifiedBy: null,
    fields: [
      {
        fieldName: "qualification.award",
        value: "Doctor of Philosophy",
        confidence: 0.94,
        validationStatus: "valid",
        sourcePage: 1,
        sourceBbox: { x: 0.2140, y: 0.3410, w: 0.4400, h: 0.0500 },
      },
      {
        fieldName: "qualification.institution",
        value: "Alheri University of Technology",
        confidence: 0.88,
        validationStatus: "valid",
        sourcePage: 1,
        sourceBbox: { x: 0.2010, y: 0.4020, w: 0.5200, h: 0.0430 },
      },
      {
        fieldName: "qualification.year",
        value: 2018,
        confidence: 0.66,
        validationStatus: "low_confidence",
        sourcePage: 1,
        sourceBbox: { x: 0.6180, y: 0.4730, w: 0.1120, h: 0.0360 },
      },
      {
        fieldName: "certificate.issue_date",
        value: "2019-11-14",
        confidence: 0.93,
        validationStatus: "mismatch",
        sourcePage: 1,
        sourceBbox: { x: 0.2240, y: 0.6180, w: 0.2040, h: 0.0380 },
      },
      {
        fieldName: "certificate.serial",
        value: "AUT/PhD/2019/0417",
        confidence: 0.58,
        validationStatus: "low_confidence",
        sourcePage: 1,
        sourceBbox: { x: 0.6240, y: 0.6180, w: 0.2480, h: 0.0380 },
      },
      {
        fieldName: "staff.date_of_birth",
        value: null,
        confidence: 0,
        validationStatus: "unreadable",
        sourcePage: 1,
        sourceBbox: { x: 0.2240, y: 0.7240, w: 0.3000, h: 0.0340 },
      },
    ],
  },
  {
    id: "e1000000-0000-4000-8000-000000000002",
    documentId: "d1000000-0000-4000-8000-000000000002",
    documentName: "msc-certificate-2021.pdf",
    documentType: "msc_certificate",
    applicationId: "a1000000-0000-4000-8000-000000000002",
    applicationReference: "APP-2026-009",
    staffName: "Ngozi Umeh",
    model: "fixture-extract-v1",
    promptVersion: "extract-v1",
    extractedAt: "2026-11-20T09:04:00Z",
    status: "verified",
    verifiedAt: "2026-11-20T09:12:00Z",
    verifiedBy: "Grace Adeyemi",
    fields: [
      {
        fieldName: "qualification.award",
        value: "Master of Engineering",
        confidence: 0.96,
        validationStatus: "valid",
        sourcePage: 1,
        sourceBbox: { x: 0.2080, y: 0.3380, w: 0.4200, h: 0.0480 },
      },
      {
        fieldName: "qualification.institution",
        value: "Alheri University of Technology",
        confidence: 0.91,
        validationStatus: "valid",
        sourcePage: 1,
        sourceBbox: { x: 0.2020, y: 0.3980, w: 0.5100, h: 0.0420 },
      },
      {
        fieldName: "qualification.year",
        value: 2021,
        confidence: 0.89,
        validationStatus: "valid",
        sourcePage: 1,
        sourceBbox: { x: 0.6100, y: 0.4700, w: 0.1100, h: 0.0350 },
      },
      {
        fieldName: "certificate.serial",
        value: "AUT/MEng/2021/0088",
        confidence: 0.84,
        validationStatus: "valid",
        sourcePage: 1,
        sourceBbox: { x: 0.6200, y: 0.6160, w: 0.2500, h: 0.0370 },
      },
    ],
  },
  {
    id: "e1000000-0000-4000-8000-000000000003",
    documentId: "d1000000-0000-4000-8000-000000000004",
    documentName: "phd-certificate-2017.pdf",
    documentType: "phd_certificate",
    applicationId: "a1000000-0000-4000-8000-000000000004",
    applicationReference: "APP-2026-018",
    staffName: "Halima Suleiman",
    model: "fixture-extract-v1",
    promptVersion: "extract-v1",
    extractedAt: "2026-12-08T10:40:00Z",
    status: "verified",
    verifiedAt: "2026-12-08T11:02:00Z",
    verifiedBy: "Grace Adeyemi",
    fields: [
      {
        fieldName: "qualification.award",
        value: "Doctor of Philosophy",
        confidence: 0.95,
        validationStatus: "valid",
        sourcePage: 1,
        sourceBbox: { x: 0.2160, y: 0.3400, w: 0.4300, h: 0.0490 },
      },
      {
        fieldName: "qualification.institution",
        value: "Alheri University of Technology",
        confidence: 0.90,
        validationStatus: "valid",
        sourcePage: 1,
        sourceBbox: { x: 0.2030, y: 0.4000, w: 0.5150, h: 0.0420 },
      },
      {
        fieldName: "qualification.year",
        value: 2017,
        confidence: 0.87,
        validationStatus: "valid",
        sourcePage: 1,
        sourceBbox: { x: 0.6120, y: 0.4710, w: 0.1090, h: 0.0350 },
      },
      {
        fieldName: "certificate.issue_date",
        value: "2017-11-30",
        confidence: 0.92,
        validationStatus: "valid",
        sourcePage: 1,
        sourceBbox: { x: 0.2260, y: 0.6170, w: 0.2020, h: 0.0370 },
      },
      {
        fieldName: "certificate.serial",
        value: "AUT/PhD/2017/0231",
        confidence: 0.81,
        validationStatus: "valid",
        sourcePage: 1,
        sourceBbox: { x: 0.6210, y: 0.6170, w: 0.2470, h: 0.0370 },
      },
    ],
  },
  {
    id: "e1000000-0000-4000-8000-000000000004",
    documentId: "d1000000-0000-4000-8000-000000000005",
    documentName: "appointment-letter-2018.pdf",
    documentType: "appointment_letter",
    applicationId: "a1000000-0000-4000-8000-000000000004",
    applicationReference: "APP-2026-018",
    staffName: "Halima Suleiman",
    model: "fixture-extract-v1",
    promptVersion: "extract-v1",
    extractedAt: "2026-12-08T10:52:00Z",
    status: "verified",
    verifiedAt: "2026-12-08T11:02:00Z",
    verifiedBy: "Grace Adeyemi",
    fields: [
      {
        fieldName: "staff.full_name",
        value: "Halima Suleiman",
        confidence: 0.97,
        validationStatus: "valid",
        sourcePage: 1,
        sourceBbox: { x: 0.2120, y: 0.2680, w: 0.3100, h: 0.0360 },
      },
      {
        fieldName: "staff.staff_id",
        value: "AUT/CS/0207",
        confidence: 0.94,
        validationStatus: "valid",
        sourcePage: 1,
        sourceBbox: { x: 0.2110, y: 0.3180, w: 0.2320, h: 0.0340 },
      },
      {
        fieldName: "appointment.rank",
        value: "Lecturer",
        confidence: 0.89,
        validationStatus: "valid",
        sourcePage: 1,
        sourceBbox: { x: 0.2100, y: 0.3860, w: 0.2680, h: 0.0350 },
      },
      {
        fieldName: "appointment.start_date",
        value: "2018-11-05",
        confidence: 0.86,
        validationStatus: "valid",
        sourcePage: 1,
        sourceBbox: { x: 0.2100, y: 0.4360, w: 0.2010, h: 0.0340 },
      },
    ],
  },
];

const ZERO_HASH = "0".repeat(64);

/**
 * Eight contiguous events for the demo tenant. Stored and recomputed digests
 * are identical because the seeded chain is intact; the UI renders the two
 * values the database returns and never computes a digest in JavaScript.
 */
export const DEMO_AUDIT_EVENTS: AuditEventRow[] = [
  {
    seq: 1,
    id: "c1000000-0000-4000-8000-000000000001",
    action: "application.created",
    actorName: "Musa Bello",
    entityType: "promotion_application",
    entityId: "a1000000-0000-4000-8000-000000000003",
    occurredAt: "2026-10-02T09:05:00Z",
    prevHash: ZERO_HASH,
    storedHash:
      "dcc94fd41a5ca5f9eed7141d9458d2ef9b7c03a0b2953f62b9a6160927437943",
    recomputedHash:
      "dcc94fd41a5ca5f9eed7141d9458d2ef9b7c03a0b2953f62b9a6160927437943",
    hashOk: true,
    linkOk: true,
    seqOk: true,
    content: {
      reference: "APP-2026-002",
      policy_version: DEMO_POLICY_VERSION,
    },
  },
  {
    seq: 2,
    id: "c1000000-0000-4000-8000-000000000002",
    action: "document.uploaded",
    actorName: "Musa Bello",
    entityType: "document",
    entityId: "d1000000-0000-4000-8000-000000000003",
    occurredAt: "2026-10-02T09:41:00Z",
    prevHash:
      "dcc94fd41a5ca5f9eed7141d9458d2ef9b7c03a0b2953f62b9a6160927437943",
    storedHash:
      "2deafab8251e2978b605c310684ee570c3dbdf15780e061ab86159af135e7db1",
    recomputedHash:
      "2deafab8251e2978b605c310684ee570c3dbdf15780e061ab86159af135e7db1",
    hashOk: true,
    linkOk: true,
    seqOk: true,
    content: {
      filename: "phd-certificate-2017.pdf",
      mime: "application/pdf",
      bytes: 184320,
    },
  },
  {
    seq: 3,
    id: "c1000000-0000-4000-8000-000000000003",
    action: "application.submitted",
    actorName: "Musa Bello",
    entityType: "promotion_application",
    entityId: "a1000000-0000-4000-8000-000000000003",
    occurredAt: "2026-10-02T09:58:00Z",
    prevHash:
      "2deafab8251e2978b605c310684ee570c3dbdf15780e061ab86159af135e7db1",
    storedHash:
      "7b17e94c5f68ddaa518ad0fb2e157255fae6791356550fa6b5f544eb57d1d0c6",
    recomputedHash:
      "7b17e94c5f68ddaa518ad0fb2e157255fae6791356550fa6b5f544eb57d1d0c6",
    hashOk: true,
    linkOk: true,
    seqOk: true,
    content: {
      reference: "APP-2026-002",
      from_rank: "Lecturer",
      to_rank: "Senior Lecturer",
      stage: "central_review",
    },
  },
  {
    seq: 4,
    id: "c1000000-0000-4000-8000-000000000004",
    action: "extraction.verified",
    actorName: "Grace Adeyemi",
    entityType: "document_extraction",
    entityId: "e1000000-0000-4000-8000-000000000003",
    occurredAt: "2026-10-03T11:20:00Z",
    prevHash:
      "7b17e94c5f68ddaa518ad0fb2e157255fae6791356550fa6b5f544eb57d1d0c6",
    storedHash:
      "677cf1f030d4a78ec734ba022e4b6633b943cbe89139587ed33197b8a16ad346",
    recomputedHash:
      "677cf1f030d4a78ec734ba022e4b6633b943cbe89139587ed33197b8a16ad346",
    hashOk: true,
    linkOk: true,
    seqOk: true,
    content: {
      extraction_id: "e1000000-0000-4000-8000-000000000003",
      prompt_version: "extract-v1",
      overrides: 0,
    },
  },
  {
    seq: 5,
    id: "c1000000-0000-4000-8000-000000000005",
    action: "application.approved",
    actorName: "Grace Adeyemi",
    entityType: "promotion_application",
    entityId: "a1000000-0000-4000-8000-000000000003",
    occurredAt: "2026-10-14T14:02:00Z",
    prevHash:
      "677cf1f030d4a78ec734ba022e4b6633b943cbe89139587ed33197b8a16ad346",
    storedHash:
      "c9ae60606b89d6bb6f922d91dff670903082cf6f3bdaef63f5c3486d2720c091",
    recomputedHash:
      "c9ae60606b89d6bb6f922d91dff670903082cf6f3bdaef63f5c3486d2720c091",
    hashOk: true,
    linkOk: true,
    seqOk: true,
    content: {
      reference: "APP-2026-002",
      policy_version: DEMO_POLICY_VERSION,
      decision: "approved",
      comment: "Approved. Extracted evidence verified with no overrides.",
    },
  },
  {
    seq: 6,
    id: "c1000000-0000-4000-8000-000000000006",
    action: "staff_record.created",
    actorName: "Musa Bello",
    entityType: "staff_record",
    entityId: "10000000-0000-4000-8000-000000000001",
    occurredAt: "2026-11-28T10:09:00Z",
    prevHash:
      "c9ae60606b89d6bb6f922d91dff670903082cf6f3bdaef63f5c3486d2720c091",
    storedHash:
      "aac2b7f603e24d48024093f992ec101385761b3987e8f122f947033e8b901244",
    recomputedHash:
      "aac2b7f603e24d48024093f992ec101385761b3987e8f122f947033e8b901244",
    hashOk: true,
    linkOk: true,
    seqOk: true,
    content: {
      staff_number: "AUT/CS/0194",
      department: "Computer Science",
    },
  },
  {
    seq: 7,
    id: "c1000000-0000-4000-8000-000000000007",
    action: "document.uploaded",
    actorName: "Musa Bello",
    entityType: "document",
    entityId: "d1000000-0000-4000-8000-000000000001",
    occurredAt: "2026-11-28T10:22:00Z",
    prevHash:
      "aac2b7f603e24d48024093f992ec101385761b3987e8f122f947033e8b901244",
    storedHash:
      "4b11913b4cc97533688251683cb137c9f6205a8fc904404edcbe7b793f8b0a9d",
    recomputedHash:
      "4b11913b4cc97533688251683cb137c9f6205a8fc904404edcbe7b793f8b0a9d",
    hashOk: true,
    linkOk: true,
    seqOk: true,
    content: {
      filename: "phd-certificate-2019.pdf",
      mime: "application/pdf",
      bytes: 201744,
    },
  },
  {
    seq: 8,
    id: "c1000000-0000-4000-8000-000000000008",
    action: "application.submitted",
    actorName: "Musa Bello",
    entityType: "promotion_application",
    entityId: "a1000000-0000-4000-8000-000000000001",
    occurredAt: "2026-11-28T10:31:00Z",
    prevHash:
      "4b11913b4cc97533688251683cb137c9f6205a8fc904404edcbe7b793f8b0a9d",
    storedHash:
      "0e19fc057ce207153c4a98b5c5b381e0c12f3445c4f02a4dfe1742129acb5afa",
    recomputedHash:
      "0e19fc057ce207153c4a98b5c5b381e0c12f3445c4f02a4dfe1742129acb5afa",
    hashOk: true,
    linkOk: true,
    seqOk: true,
    content: {
      reference: "APP-2026-014",
      from_rank: "Lecturer",
      to_rank: "Senior Lecturer",
      stage: "central_review",
    },
  },
];

export const DEMO_AUDIT_SUMMARY: AuditChainSummary = {
  valid: true,
  firstInvalidSeq: null,
  checked: DEMO_AUDIT_EVENTS.length,
};

export const DEMO_TIMELINE: TimelineEntry[] = [
  {
    id: "t-1",
    label: "Application created",
    actorName: "Musa Bello",
    occurredAt: "2026-11-28T10:09:00Z",
  },
  {
    id: "t-2",
    label: "Document uploaded",
    actorName: "Musa Bello",
    occurredAt: "2026-11-28T10:22:00Z",
    detail: "phd-certificate-2019.pdf",
  },
  {
    id: "t-3",
    label: "Submitted for central review",
    actorName: "Musa Bello",
    occurredAt: "2026-11-28T10:31:00Z",
  },
  {
    id: "t-4",
    label: "Extraction flagged for a human decision",
    actorName: "Extraction worker",
    occurredAt: "2026-12-01T08:15:00Z",
    detail: "2 fields need an explicit decision, 2 more are low confidence",
  },
];
