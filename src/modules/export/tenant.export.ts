// Tenant export service & archive builder (PR-52, UX-32, TEN-18, RATE-5, SEC-5; T-122).
// DEL-2 auto-discovered `export` surface (`*.export.ts`).
// Closes Findings #1, #2, #3, #4, #6, #7, #8, #9 of t122/PLAN-REVIEW-codex-panel3.md:
// - Consumes real HYG-026 StepUp (verifyStepUp) on BOTH export request AND release (never forgeable).
// - Enforces lifecycle IN ('live','suspended','exit') on request, list, and release (refuses closed).
// - Release boundary verifies canonical persisted manifest_json === manifest_sha256, checks 1-to-1
//   (path, kind, size, sha256) + byte SHA-256 + pilot ceilings BEFORE building ZIP and BEFORE calling
//   export_release_commit (which appends success audit); any failure rolls back with zero bytes,
//   zero success audit, and a surviving separate-transaction denial audit.
// - Never logs patient names, clinical content, WhatsApp bodies, media bytes, or secrets.
import type pg from "pg";
import { verifyStepUp, type StepUp } from "../../auth/server";
import { withTenantContext, type TenantContext } from "../../db/rls/context";
import { CommandError, type ErrorCode } from "../../lib/command";
import { decryptField, type KekRing, type TenantKeys, type WrappedDek } from "../../lib/keys/envelope";
import { configuredObjects, type ConfiguredObjects } from "../../lib/object-store";
import { csvCell } from "../accounting/subledgers/subledgers";
import { doseDecimal, type Point } from "../treatment/point-sums";
import { mediaObjectKey, readMediaObject } from "../clinical/media/store";
import { renderPdf, type PdfLine } from "../clinical/records/pdf";
import {
  assertPilotCeilings,
  csvPath,
  ExportRuleError,
  exportZip,
  fhirPath,
  MAX_ENTRIES,
  MAX_FILE_BYTES,
  MAX_TOTAL_BYTES,
  mediaPath,
  parseVerifiedManifest,
  pdfPath,
  ROW_FAMILIES,
  ROW_FAMILY_NAMES,
  type RowFamily,
  sha256,
  signaturePath,
  zipPieces,
  zipSize,
  verifyManifest,
  type ExportFile,
  type ExportState,
  type FileKind,
} from "./export";
import { configuredExportStore, type ExportStore } from "./store";

const CODE = /^(ERR_[A-Z_]+):\s*(.*)$/;
const KNOWN = new Set([
  "ERR_FORBIDDEN",
  "ERR_NOT_FOUND",
  "ERR_INVALID_INPUT",
  "ERR_VERSION_CONFLICT",
  "ERR_TENANT_SUSPENDED",
  "ERR_RATE_LIMITED",
  "ERR_EXPIRED",
  "ERR_IMMUTABLE",
]);

function mapDbError(e: unknown): never {
  if (e instanceof CommandError) throw e;
  const msg = (e as { message?: string }).message ?? "";
  const m = CODE.exec(msg);
  if (m && KNOWN.has(m[1])) throw new ExportRuleError(m[1] as ErrorCode, m[2]);
  throw e;
}

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    mapDbError(e);
  }
}

export type TenantExportSummary = {
  id: string;
  state: ExportState;
  requestedAt: string;
  completedAt: string | null;
  expiresAt: string | null;
  sizeBytes: number | null;
  fileCount: number | null;
  manifestSha256: string | null;
  downloadCount: number;
  errorCode: string | null;
  purgedAt: string | null;
};

// ── Owner request (Mulai Ekspor): HYG-026 fresh step-up + SQL owner/2FA/lifecycle/RATE-5/in-flight ──
export async function requestTenantExport(
  db: pg.ClientBase,
  key: string,
  stepUp: StepUp,
): Promise<{ id: string; replayed: boolean }> {
  if (!(await verifyStepUp(db, stepUp))) {
    throw new ExportRuleError("ERR_FORBIDDEN", "step_up_required");
  }
  const r = (
    await call(() =>
      db.query<{ r: { id: string; replayed: boolean } }>(`select public.export_request($1) as r`, [key]),
    )
  ).rows[0].r;
  return { id: r.id, replayed: Boolean(r.replayed) };
}

// ── Owner list (UX-32): owner-only; metadata only; refuses closed tenants ──
export async function listTenantExports(db: pg.ClientBase): Promise<{ jobs: TenantExportSummary[]; now: string }> {
  const raw = (
    await call(() => db.query<{ r: { now: string; jobs: Record<string, unknown>[] } }>(`select public.export_list() as r`))
  ).rows[0].r;
  return {
    now: raw.now,
    jobs: (raw.jobs ?? []).map((x) => ({
      id: x.id as string,
      state: x.state as ExportState,
      requestedAt: x.requested_at as string,
      completedAt: (x.completed_at as string | null) ?? null,
      expiresAt: (x.expires_at as string | null) ?? null,
      sizeBytes: x.size_bytes == null ? null : Number(x.size_bytes),
      fileCount: x.file_count == null ? null : Number(x.file_count),
      manifestSha256: (x.manifest_sha256 as string | null) ?? null,
      downloadCount: Number(x.download_count ?? 0),
      errorCode: (x.error_code as string | null) ?? null,
      purgedAt: (x.purged_at as string | null) ?? null,
    })),
  };
}

// Persists a content-free denial audit in a separate non-rolled-back transaction (Finding #8).
export async function recordExportDenialAudit(
  pool: pg.Pool,
  ctx: TenantContext,
  exportId: string | null,
  reasonCode: string,
): Promise<void> {
  const safeReason = /^[a-z][a-z0-9_]{1,48}$/.test(reasonCode) ? reasonCode : "export_release_denied";
  try {
    await withTenantContext(pool, ctx, async (db) => {
      await db.query(`select public.export_audit_denial($1, $2)`, [exportId, safeReason]);
    });
  } catch {
    // Non-fatal if caller context itself is invalid/revoked; primary denial still throws.
  }
}

export type ReleaseExportResult = {
  zip: Uint8Array; // empty when `pieces` holds the archive
  pieces: AsyncGenerator<Uint8Array> | null; // an archive too large to be held in memory, file by file
  fileName: string;
  manifestSha256: string;
  sizeBytes: number;
};

type LoadedReleaseRow = {
  export_id: string;
  tenant_id: string;
  published_generation: number;
  completed_at: string;
  manifest_json: string;
  manifest_sha256: string;
  path: string | null;
  kind: FileKind | null;
  sha256: string | null;
  size: string | number | null;
  bytes: Buffer | null;
};

// ── Single guarded release boundary (Findings #3, #4, #6, #7, #8) ──
// Acquires per-tenant export lock + row lock in SQL, verifies HYG-026 fresh step-up, lifecycle,
// expiry, canonical manifest_json === manifest_sha256, 1-to-1 file rows + byte SHA-256 + pilot
// ceilings, builds ZIP, and ONLY THEN calls export_release_commit (which increments download_count
// and appends audit_append 'success'). Any refusal rolls back and logs a surviving denial audit.
// An archive above `whole` in the object store (0452) is held against the manifest by its rows first and file by file while it is sent: a file
// that was changed breaks the download off and leaves a denial in the log beside the release.
export async function releaseTenantExport(
  pool: pg.Pool,
  ctx: TenantContext,
  exportId: string,
  stepUp: StepUp,
  store: ExportStore = configuredExportStore(),
  whole: number = MAX_TOTAL_BYTES,
): Promise<ReleaseExportResult> {
  try {
    return await withTenantContext(pool, ctx, async (db) => {
      if (!(await verifyStepUp(db, stepUp))) {
        throw new ExportRuleError("ERR_FORBIDDEN", "step_up_required");
      }

      const rows = (
        await call(() =>
          db.query<LoadedReleaseRow>(`select * from public.export_release_load($1)`, [exportId]),
        )
      ).rows;
      if (rows.length === 0) {
        throw new ExportRuleError("ERR_NOT_FOUND", "export");
      }

      const head = rows[0];
      if (head.tenant_id !== ctx.tenantId || head.export_id !== exportId) {
        throw new ExportRuleError("ERR_VERSION_CONFLICT", "manifest_identity_mismatch");
      }

      const manifest = parseVerifiedManifest(head.manifest_json, head.manifest_sha256, {
        tenantId: ctx.tenantId,
        exportId,
        generation: head.published_generation,
      });

      if (!store.inDatabase && manifest.files.reduce((n, f) => n + f.size, 0) > whole) {
        const listed = new Map(manifest.files.map((f) => [f.path, f]));
        for (const r of rows) {
          const f = r.path === null ? undefined : listed.get(r.path);
          if (!f || r.bytes !== null || r.kind !== f.kind || r.sha256 !== f.sha256 || Number(r.size) !== f.size) throw new ExportRuleError("ERR_VERSION_CONFLICT", "manifest_integrity:rows");
          listed.delete(f.path);
        }
        if (listed.size > 0) throw new ExportRuleError("ERR_VERSION_CONFLICT", "manifest_integrity:missing");
        await call(() => db.query(`select public.export_release_commit($1)`, [exportId]));
        const load = (path: string) => store.get({ tenantId: head.tenant_id, exportId, generation: head.published_generation, path });
        return {
          zip: new Uint8Array(),
          pieces: deniedWhenBroken(pool, ctx, exportId, zipPieces(manifest, load, new Date(head.completed_at))),
          fileName: `ekspor-${exportId}.zip`,
          manifestSha256: head.manifest_sha256,
          sizeBytes: zipSize(manifest),
        };
      }

      const files: ExportFile[] = [];
      for (const r of rows) {
        if (r.path === null) continue;
        if (!r.kind || !r.sha256) {
          throw new ExportRuleError("ERR_VERSION_CONFLICT", "export_bytes_missing");
        }
        // A row without bytes is a file in the object store (0168); the database store refuses it as missing.
        // lazy: the objects are fetched while the release holds the tenant export lock (≤ 256 MiB per export, PR-52 ceilings).
        const bytes = r.bytes !== null
          ? new Uint8Array(r.bytes)
          : await store.get({ tenantId: head.tenant_id, exportId, generation: head.published_generation, path: r.path });
        if (bytes.byteLength !== Number(r.size)) {
          throw new ExportRuleError("ERR_VERSION_CONFLICT", "export_size_mismatch");
        }
        files.push({ path: r.path, kind: r.kind, bytes });
      }

      assertPilotCeilings(files);
      const problems = verifyManifest(manifest, files);
      if (problems.length > 0) {
        throw new ExportRuleError("ERR_VERSION_CONFLICT", `manifest_integrity:${problems[0]}`);
      }

      const zip = exportZip(manifest, files, new Date(head.completed_at));

      // Success audit and download_count increment happen ONLY AFTER full integrity & ZIP verification!
      await call(() => db.query(`select public.export_release_commit($1)`, [exportId]));

      return {
        zip,
        pieces: null,
        fileName: `ekspor-${exportId}.zip`,
        manifestSha256: head.manifest_sha256,
        sizeBytes: zip.byteLength,
      };
    });
  } catch (e) {
    await recordExportDenialAudit(pool, ctx, exportId, denialReason(e));
    throw e;
  }
}
const denialReason = (e: unknown) =>
  (e instanceof ExportRuleError ? e.reason.replace(/[^a-z0-9_]/gi, "_").toLowerCase().slice(0, 48) : "export_release_failed") || "export_release_denied";
async function* deniedWhenBroken(pool: pg.Pool, ctx: TenantContext, exportId: string, pieces: AsyncGenerator<Uint8Array>): AsyncGenerator<Uint8Array> {
  try {
    yield* pieces;
  } catch (e) {
    await recordExportDenialAudit(pool, ctx, exportId, denialReason(e));
    throw e;
  }
}

// ── Snapshot-to-files builder (Finding #9: explicit data inventory, D2 local-ID FHIR, D3/D4 media & WA) ──
export type TenantSnapshot = {
  tenant: { id: string; legal_name: string };
  tenant_keys: { version: number; wrapped: string }[];
  patients: {
    id: string;
    mrn: string;
    full_name: string;
    birth_date: string;
    sex: string;
    identity_type: string;
    identity_enc: string | null;
    religion: string;
    occupation: string;
    education: string;
    marital_status: string;
    address: string | null;
    ihs_patient_id: string | null;
    registered_branch_id: string;
    created_at: string;
    phone: string | null;
  }[];
  visits: {
    id: string;
    branch_id: string;
    branch_name: string;
    patient_id: string;
    kind: string;
    checked_in_at: string;
    closed_at: string | null;
    purpose?: string | null; // 0280
  }[];
  record_versions: {
    id: string;
    branch_id: string;
    branch_name: string;
    examination_id: string;
    visit_id: string;
    patient_id: string;
    version: number;
    kind: string;
    author_name: string;
    signed_at: string | null;
    created_at: string;
    content: Record<string, unknown>;
  }[];
  // HYG-AUDIT-55 (0169): signed addenda, the only late clinical entry (Pasal 30(6)). Optional for snapshots built before 0169.
  record_addenda?: {
    id: string;
    branch_id: string;
    branch_name: string;
    examination_id: string;
    visit_id: string;
    patient_id: string;
    seq: number;
    base_version_id: string;
    body: string;
    reason: string;
    content_hash: string;
    author_name: string;
    created_as: string;
    created_at: string;
  }[];
  // 0242: finished treatments with their signed notes; optional as the addenda.
  treatments?: (Record<"execution_id" | "branch_id" | "patient_id" | "visit_id" | "treatment" | "outcome" | "started_at" | "finished_at", string>
    & Record<"performer" | "note_kind" | "note" | "reason" | "signed_by" | "signed_as" | "signed_at" | "content_hash", string | null> & { note_version: number | null; note_fields?: string | null; observations?: Record<string, unknown>[] | null })[];
  // 0424: every version of the points and doses really given; optional as the treatments.
  treatment_points?: (Record<"execution_id" | "branch_id" | "patient_id" | "visit_id" | "saved_as" | "saved_at", string> & Record<"saved_by" | "reason" | "signed_at" | "content_hash", string | null>
    & { version: number; points: Point[] })[];
  // 0280: what each finished treatment used; optional as the treatments. No batch: an estimated bulk material.
  treatment_materials?: { execution_id: string; branch_id: string; patient_id: string; visit_id: string; material: string; unit: string; amount: number;
    batch_no: string | null; expiry: string | null; estimated: boolean }[];
  media: {
    id: string;
    patient_id: string;
    content_type: string;
    sha256: string;
    content_b64: string | null; // null: the bytes are in the object store (0168); the worker reads them (mediaBytes)
  }[];
  invoices: {
    id: string;
    branch_id: string;
    patient_id: string;
    visit_id: string | null;
    number: string | null;
    state: string;
    issued_at: string | null;
    created_at: string;
  }[];
  invoice_lines: {
    id: string;
    invoice_id: string;
    item_id: string;
    quantity: number;
    unit_price: number;
    discount: number;
    line_total: number;
    tax_category: string;
    vat_base: number;
    vat_amount: number;
    created_at: string;
  }[];
  payments: {
    id: string;
    branch_id: string;
    invoice_id: string;
    patient_id: string;
    method: string;
    amount: number;
    is_simulated: boolean;
    received_at: string;
  }[];
  packages: {
    id: string;
    sold_branch_id: string;
    patient_id: string;
    invoice_id: string;
    item_id: string;
    price: number;
    state: string;
    validity_end: string | null;
    created_at: string;
  }[];
  balance_entries: {
    id: string;
    account_id: string;
    patient_id: string;
    branch_id: string;
    kind: string;
    amount: number;
    balance_after: number;
    created_at: string;
  }[];
  receivables: {
    id: string;
    branch_id: string;
    patient_id: string;
    visit_id: string | null;
    amount: number;
    collected_amount: number;
    written_off_amount: number;
    state: string;
    created_at: string;
  }[];
  journal_entries: {
    id: string;
    kind: string;
    event: string;
    source_kind: string;
    source_id: string;
    business_date: string;
    period: string;
    posted_at: string;
  }[];
  journal_lines: {
    id: string;
    entry_id: string;
    account_id: string;
    branch_id: string | null;
    debit: number;
    credit: number;
  }[];
  leads: {
    id: string;
    branch_id: string | null;
    source: string;
    patient_id: string | null;
    contact_name_enc: string | null;
    contact_phone: string | null;
    stage: string;
    created_at: string;
  }[];
  conversations: {
    id: string;
    branch_id: string | null;
    patient_id: string | null;
    contact_wa_id: string | null;
    contact_name_enc: string | null;
    state: string;
    last_inbound_at: string | null;
    created_at: string;
  }[];
  messages: {
    id: string;
    conversation_id: string;
    direction: string;
    kind: string;
    body_enc: string | null;
    status: string;
    created_at: string;
  }[];
  // 0452: the lists of public.export_rows, one flat record per row; optional as the treatments.
  rows?: Partial<Record<RowFamily, Record<string, unknown>[]>>;
};

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

// Producers' canonical AEAD purpose identifiers (patients/identity, crm/leads/leads.ts, messaging/inbox/inbox.ts).
export const EXPORT_DECRYPT_PURPOSES = {
  patientIdentity: "patient.identity",
  leadContact: "lead.contact",
  conversationContact: "message.contact",
  messageBody: "message.body",
} as const;

// Fail-closed field decryption (R3 P1-1): if an encrypted column is present, missing keys or
// decryption errors MUST abort the export visibly instead of silently publishing "[encrypted]".
function requireDecrypt(
  ring: KekRing | undefined,
  keys: TenantKeys | undefined,
  purpose: string,
  enc: string | null,
): string {
  if (!enc) return "";
  if (!ring || !keys) {
    throw new ExportRuleError("ERR_INVALID_INPUT", "decrypt_failed");
  }
  try {
    return decryptField(ring, keys, purpose, enc);
  } catch {
    throw new ExportRuleError("ERR_INVALID_INPUT", "decrypt_failed");
  }
}

const s = (v: unknown): string | null => (v == null ? null : String(v));

function groupBy<T>(rows: readonly T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of rows) {
    const g = m.get(key(x));
    if (g) g.push(x);
    else m.set(key(x), [x]);
  }
  return m;
}

function buildPatientFhirBundle(
  patient: TenantSnapshot["patients"][number],
  nikPlain: string,
  visits: TenantSnapshot["visits"],
  versions: TenantSnapshot["record_versions"],
): Uint8Array {
  const entries: Record<string, unknown>[] = [
    {
      fullUrl: `urn:uuid:${patient.id}`,
      resource: {
        resourceType: "Patient",
        id: patient.id,
        identifier: [
          { system: "urn:clinic-dashboard:mrn", value: patient.mrn },
          ...(nikPlain && nikPlain !== "[encrypted]"
            ? [{ system: "https://fhir.kemkes.go.id/id/nik", value: nikPlain }]
            : []),
          ...(patient.ihs_patient_id
            ? [{ system: "https://fhir.kemkes.go.id/id/ihs-number", value: patient.ihs_patient_id }]
            : []),
        ],
        name: [{ text: patient.full_name }],
        gender: patient.sex,
        birthDate: patient.birth_date,
        ...(patient.phone ? { telecom: [{ system: "phone", value: patient.phone }] } : {}),
        ...(patient.address ? { address: [{ text: patient.address }] } : {}),
      },
    },
  ];

  for (const v of visits) {
    entries.push({
      fullUrl: `urn:uuid:${v.id}`,
      resource: {
        resourceType: "Encounter",
        id: v.id,
        status: v.closed_at ? "finished" : "in-progress",
        subject: { reference: `Patient/${patient.id}` },
        period: { start: v.checked_in_at, ...(v.closed_at ? { end: v.closed_at } : {}) },
        serviceProvider: { display: v.branch_name },
      },
    });
  }

  for (const rv of versions) {
    const content = rv.content ?? {};
    const icd = Array.isArray(content.icd10_codes) ? (content.icd10_codes as string[]) : [];
    for (let i = 0; i < icd.length; i++) {
      entries.push({
        fullUrl: `urn:uuid:${rv.id}-cond-${i}`,
        resource: {
          resourceType: "Condition",
          id: `${rv.id}-cond-${i}`,
          subject: { reference: `Patient/${patient.id}` },
          encounter: { reference: `Encounter/${rv.visit_id}` },
          code: { coding: [{ system: "http://hl7.org/fhir/sid/icd-10", code: icd[i] }] },
          recordedDate: rv.signed_at ?? rv.created_at,
        },
      });
    }
    const vitals = (content.vitals && typeof content.vitals === "object" ? content.vitals : {}) as Record<string, unknown>;
    for (const [vk, vv] of Object.entries(vitals)) {
      if (typeof vv !== "number") continue;
      entries.push({
        fullUrl: `urn:uuid:${rv.id}-obs-${vk}`,
        resource: {
          resourceType: "Observation",
          id: `${rv.id}-obs-${vk}`,
          status: "final",
          subject: { reference: `Patient/${patient.id}` },
          encounter: { reference: `Encounter/${rv.visit_id}` },
          code: { text: vk },
          valueQuantity: { value: vv },
          effectiveDateTime: rv.signed_at ?? rv.created_at,
        },
      });
    }
  }

  return new TextEncoder().encode(
    JSON.stringify({ resourceType: "Bundle", type: "collection", entry: entries }, null, 2) + "\n",
  );
}

function buildRecordPdf(
  clinicName: string,
  patient: TenantSnapshot["patients"][number],
  rv: TenantSnapshot["record_versions"][number],
  addenda: NonNullable<TenantSnapshot["record_addenda"]> = [],
): Uint8Array {
  const c = rv.content ?? {};
  const lines: PdfLine[] = [
    { text: `Rekam Medis - ${clinicName}`, bold: true },
    { text: `Pasien: ${patient.full_name} (${patient.mrn}), lahir ${patient.birth_date}` },
    { text: `Cabang: ${rv.branch_name} | Penulis: ${rv.author_name} | Versi ${rv.version} (${rv.kind})` },
    { text: `Ditandatangani: ${rv.signed_at ?? rv.created_at}` },
    { text: "" },
  ];
  for (const [k, label] of [
    ["subjective", "Subjektif"],
    ["objective", "Objektif"],
    ["assessment", "Asesmen"],
    ["plan_note", "Rencana"],
  ] as const) {
    if (typeof c[k] === "string" && c[k]) lines.push({ text: `${label}: ${c[k]}` });
  }
  if (Array.isArray(c.icd10_codes) && c.icd10_codes.length > 0) {
    lines.push({ text: `Diagnosis (ICD-10): ${(c.icd10_codes as string[]).join(", ")}` });
  }
  // 0169: the examination's signed addenda after the content (only on its latest version's PDF), oldest first.
  for (const a of addenda) {
    lines.push({ text: "" });
    lines.push({ text: `Adendum ${a.seq} - ${a.author_name}, ${a.created_at}`, bold: true });
    for (const ln of a.body.split(/\r?\n/)) lines.push({ text: ln });
    lines.push({ text: `Alasan: ${a.reason} - sidik isi ${a.content_hash.slice(0, 16)}` });
  }
  return new Uint8Array(renderPdf(lines));
}

/** A file whose bytes lie elsewhere: a photo (perhaps in the object store) or the drawn signature of a consent. */
export type FileElsewhere = { path: string; kind: "media"; media: TenantSnapshot["media"][number] } | { path: string; kind: "media"; signatureOf: string; sha256: string };

export const buildTenantExportFiles = (snapshot: TenantSnapshot, opts: { kekRing?: KekRing } = {}): ExportFile[] =>
  Array.from(tenantExportFiles(snapshot, opts), (f) => {
    if (!("bytes" in f)) throw new ExportRuleError("ERR_VERSION_CONFLICT", "media_bytes_missing");
    return f;
  });

/** Every file of the archive in turn. `total`: how many bytes all together may have, null without a limit (object store). */
export function* tenantExportFiles(
  snapshot: TenantSnapshot,
  opts: { kekRing?: KekRing; total?: number | null } = {},
): Generator<ExportFile | FileElsewhere> {
  const maxTotal = opts.total === undefined ? MAX_TOTAL_BYTES : opts.total ?? Infinity;
  const keyMap = new Map<number, WrappedDek>(
    snapshot.tenant_keys.map((k) => [k.version, { tenantId: snapshot.tenant.id, version: k.version, wrapped: k.wrapped }]),
  );
  const maxVer = snapshot.tenant_keys.length > 0 ? Math.max(...snapshot.tenant_keys.map((k) => k.version)) : 0;
  const keys: TenantKeys | undefined =
    opts.kekRing && maxVer > 0
      ? {
          tenantId: snapshot.tenant.id,
          current: keyMap.get(maxVer)!,
          byVersion: (v: number) => keyMap.get(v),
        }
      : undefined;

  let count = 0;
  let totalBytes = 0;
  // DEC-117 Row 9 P2: enforce entry/file/total ceilings BEFORE allocating or buffering oversized
  // payloads (entry capacity check pre-generation, base64 decoded-length preflight, row-by-row CSV byte budget).
  const checkEntrySlot = () => {
    if (count >= MAX_ENTRIES) {
      throw new ExportRuleError("ERR_INVALID_INPUT", "export_too_many_entries");
    }
  };
  const checkByteBudget = (size: number) => {
    if (size > MAX_FILE_BYTES) {
      throw new ExportRuleError("ERR_INVALID_INPUT", "export_file_too_large");
    }
    if (totalBytes + size > maxTotal) {
      throw new ExportRuleError("ERR_INVALID_INPUT", "export_total_too_large");
    }
  };
  const checked = (f: ExportFile): ExportFile => {
    checkEntrySlot();
    checkByteBudget(f.bytes.byteLength);
    totalBytes += f.bytes.byteLength;
    count++;
    return f;
  };
  const estimateBase64Bytes = (b64: string): number => {
    const clean = b64.replace(/\s+/g, "");
    const pad = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
    return Math.max(0, Math.floor((clean.length * 3) / 4) - pad);
  };
  const sortedPatients = [...snapshot.patients].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const patientIndex = new Map<string, number>();
  sortedPatients.forEach((p, idx) => patientIndex.set(p.id, idx + 1));
  const visitsOf = groupBy(snapshot.visits, (v) => v.patient_id);
  const versionsOf = groupBy(snapshot.record_versions, (rv) => rv.patient_id);
  const addendaOf = groupBy(snapshot.record_addenda ?? [], (a) => a.examination_id);

  // Per-patient FHIR R4 Bundle (local IDs, D2=a)
  for (const p of sortedPatients) {
    checkEntrySlot();
    const n = patientIndex.get(p.id)!;
    const nikPlain = requireDecrypt(opts.kekRing, keys, EXPORT_DECRYPT_PURPOSES.patientIdentity, p.identity_enc);
    const pVisits = visitsOf.get(p.id) ?? [];
    const pVersions = versionsOf.get(p.id) ?? [];
    yield checked({
      path: fhirPath(n),
      kind: "fhir",
      bytes: buildPatientFhirBundle(p, nikPlain, pVisits, pVersions),
    });
    const latest = new Map<string, number>();
    for (const rv of pVersions) latest.set(rv.examination_id, Math.max(latest.get(rv.examination_id) ?? 0, rv.version));
    for (const rv of pVersions) {
      checkEntrySlot();
      const addenda = latest.get(rv.examination_id) === rv.version
        ? [...(addendaOf.get(rv.examination_id) ?? [])].sort((a, b) => a.seq - b.seq)
        : [];
      yield checked({
        path: pdfPath(n, rv.version, rv.id),
        kind: "pdf",
        bytes: buildRecordPdf(snapshot.tenant.legal_name, p, rv, addenda),
      });
    }
  }

  // Clinical media bytes stored separately (D3/D4, never logged); preflight decoded length BEFORE Buffer.from()
  for (const m of snapshot.media) {
    const n = patientIndex.get(m.patient_id);
    if (!n) continue;
    checkEntrySlot();
    const ext = EXT_BY_MIME[m.content_type] ?? "bin";
    if (m.content_b64 === null) {
      count++;
      yield { path: mediaPath(n, m.id, ext), kind: "media", media: m };
      continue;
    }
    checkByteBudget(estimateBase64Bytes(m.content_b64));
    yield checked({
      path: mediaPath(n, m.id, ext),
      kind: "media",
      bytes: new Uint8Array(Buffer.from(m.content_b64, "base64")),
    });
  }

  // The formula-safe CSV families (explicit inventory, zero runtime secrets/credentials/DEKs/auth hashes);
  // preflight entry slot BEFORE building rows and check remaining byte budget cell-by-cell BEFORE allocating row buffers.
  const csvCellBytes = (val: string | null): number => {
    if (val === null) return 0;
    let quoteCount = 0;
    for (let k = 0; k < val.length; k++) if (val.charCodeAt(k) === 34) quoteCount++;
    const raw = Buffer.byteLength(val, "utf8");
    // Exact RFC 4180 formula-safe size without allocating an escaped copy:
    // leading "'" + outer quotes + 1 extra byte per embedded '"'
    const needsQuote = quoteCount > 0 || /[,\r\n]/.test(val);
    const formulaPrefix = /^[\s\u0000-\u001f\u007f]*[=+\-@]|^[\u0000-\u001f\u007f]/.test(val) ? 1 : 0; // csvCell; an integer counts one too many
    return raw + formulaPrefix + quoteCount + (needsQuote ? 2 : 0);
  };
  // A list longer than one file may be goes on in "<family>-2.csv", with the header again.
  const addCsv = function* (family: string, buildRows: () => (string | null)[][]): Generator<ExportFile> {
    checkEntrySlot();
    const rows = buildRows();
    const size = (row: (string | null)[]) => {
      // Preflight row byte size BEFORE serializing or allocating the Buffer
      let n = Math.max(0, row.length - 1) + 2; // commas + CRLF
      for (const cell of row) {
        n += csvCellBytes(cell);
        checkByteBudget(3 + n);
      }
      return n;
    };
    // every row at full width; the BOM so that a spreadsheet reads the letters right
    const line = (row: (string | null)[]) => Buffer.from(row.map(csvCell).join(",") + "\r\n", "utf8");
    const header = Buffer.concat([Buffer.from("\uFEFF", "utf8"), line(rows[0])]);
    const head = 3 + size(rows[0]);
    let part = 1;
    let chunks = [header];
    let bytes = head;
    for (const row of rows.slice(1)) {
      const n = size(row);
      if (bytes + n > MAX_FILE_BYTES && chunks.length > 1) {
        yield checked({ path: csvPath(family, part++), kind: "csv", bytes: new Uint8Array(Buffer.concat(chunks)) });
        chunks = [header];
        bytes = head;
      }
      checkByteBudget(bytes + n);
      bytes += n;
      chunks.push(line(row));
    }
    yield checked({ path: csvPath(family, part), kind: "csv", bytes: new Uint8Array(Buffer.concat(chunks)) });
  };

  yield* addCsv("pasien", () => [
    ["id", "mrn", "full_name", "birth_date", "sex", "identity_type", "identity_number", "phone", "address", "ihs_patient_id", "registered_branch_id", "created_at",
      "religion", "occupation", "education", "marital_status"], // Permenkes 24/2022 Pasal 14; "belum_diisi" = nobody was asked (0226)
    ...sortedPatients.map((p) => [
      p.id,
      p.mrn,
      p.full_name,
      p.birth_date,
      p.sex,
      p.identity_type,
      requireDecrypt(opts.kekRing, keys, EXPORT_DECRYPT_PURPOSES.patientIdentity, p.identity_enc),
      p.phone,
      p.address,
      p.ihs_patient_id,
      p.registered_branch_id,
      p.created_at,
      p.religion, p.occupation, p.education, p.marital_status,
    ]),
  ]);

  // HYG-AUDIT-55 (0169): every signed addendum as rows too (also printed on the record PDF above).
  yield* addCsv("adendum_rekam_medis", () => [
    ["id", "branch_id", "patient_id", "visit_id", "examination_id", "seq", "base_version_id", "body", "reason", "content_hash", "author_name", "created_as", "created_at"],
    ...(snapshot.record_addenda ?? []).map((a) => [a.id, a.branch_id, a.patient_id, a.visit_id, a.examination_id, s(a.seq), a.base_version_id, a.body, a.reason,
      a.content_hash, a.author_name, a.created_as, a.created_at]),
  ]);

  yield* addCsv("kunjungan", () => [
    ["id", "branch_id", "patient_id", "kind", "checked_in_at", "closed_at", "purpose"],
    ...snapshot.visits.map((v) => [v.id, v.branch_id, v.patient_id, v.kind, v.checked_in_at, v.closed_at, s(v.purpose)]),
  ]);

  // 0242: finished treatments; one row per signed version of the note, a treatment without a note once.
  yield* addCsv("tindakan", () => [
    ["execution_id", "branch_id", "patient_id", "visit_id", "treatment", "outcome", "performer", "started_at", "finished_at", "note_version", "note_kind", "note", "reason", "signed_by",
      "signed_as", "signed_at", "content_hash", "note_fields", "observations"],
    ...(snapshot.treatments ?? []).map((t) => [t.execution_id, t.branch_id, t.patient_id, t.visit_id, t.treatment, t.outcome, t.performer, t.started_at, t.finished_at, s(t.note_version), t.note_kind,
      t.note, t.reason, t.signed_by, t.signed_as, t.signed_at, t.content_hash, s(t.note_fields), t.observations ? JSON.stringify(t.observations) : ""]),
  ]);

  // 0424: one row per point of every saved version; a version that was emptied once, without a point.
  yield* addCsv("titik_tindakan", () => [
    ["execution_id", "branch_id", "patient_id", "visit_id", "version", "saved_by", "saved_as", "saved_at", "reason", "signed_at", "content_hash", "point", "template", "x", "y", "label", "product", "dose", "unit"],
    ...(snapshot.treatment_points ?? []).flatMap((t) => {
      const head = [t.execution_id, t.branch_id, t.patient_id, t.visit_id, s(t.version), t.saved_by, t.saved_as, t.saved_at, t.reason, t.signed_at, t.content_hash];
      return t.points.length === 0 ? [[...head, "", "", "", "", "", "", "", ""]]
        : t.points.map((p, i) => [...head, s(i + 1), p.template, s(p.x), s(p.y), p.label, p.name ?? "", doseDecimal(p.dose_micro), p.dose_unit]);
    }),
  ]);

  yield* addCsv("bahan_tindakan", () => [
    ["execution_id", "branch_id", "patient_id", "visit_id", "material", "unit", "amount", "batch_no", "expiry", "estimated"],
    ...(snapshot.treatment_materials ?? []).map((m) => [m.execution_id, m.branch_id, m.patient_id, m.visit_id, m.material, m.unit, s(m.amount), m.batch_no, m.expiry, s(m.estimated)]),
  ]);

  yield* addCsv("tagihan", () => [
    ["id", "branch_id", "patient_id", "visit_id", "number", "state", "issued_at", "created_at"],
    ...snapshot.invoices.map((i) => [i.id, i.branch_id, i.patient_id, i.visit_id, i.number, i.state, i.issued_at, i.created_at]),
  ]);

  yield* addCsv("baris_tagihan", () => [
    ["id", "invoice_id", "item_id", "quantity", "unit_price", "discount", "line_total", "tax_category", "vat_base", "vat_amount", "created_at"],
    ...snapshot.invoice_lines.map((l) => [l.id, l.invoice_id, l.item_id, s(l.quantity), s(l.unit_price), s(l.discount), s(l.line_total), l.tax_category, s(l.vat_base), s(l.vat_amount), l.created_at]),
  ]);

  yield* addCsv("pembayaran", () => [
    ["id", "branch_id", "invoice_id", "patient_id", "method", "amount", "is_simulated", "received_at"],
    ...snapshot.payments.map((p) => [p.id, p.branch_id, p.invoice_id, p.patient_id, p.method, s(p.amount), s(p.is_simulated), p.received_at]),
  ]);

  yield* addCsv("paket", () => [
    ["id", "sold_branch_id", "patient_id", "invoice_id", "item_id", "price", "state", "validity_end", "created_at"],
    ...snapshot.packages.map((p) => [p.id, p.sold_branch_id, p.patient_id, p.invoice_id, p.item_id, s(p.price), p.state, p.validity_end, p.created_at]),
  ]);

  yield* addCsv("saldo", () => [
    ["id", "account_id", "patient_id", "branch_id", "kind", "amount", "balance_after", "created_at"],
    ...snapshot.balance_entries.map((b) => [b.id, b.account_id, b.patient_id, b.branch_id, b.kind, s(b.amount), s(b.balance_after), b.created_at]),
  ]);

  yield* addCsv("piutang", () => [
    ["id", "branch_id", "patient_id", "visit_id", "amount", "collected_amount", "written_off_amount", "state", "created_at"],
    ...snapshot.receivables.map((r) => [r.id, r.branch_id, r.patient_id, r.visit_id, s(r.amount), s(r.collected_amount), s(r.written_off_amount), r.state, r.created_at]),
  ]);

  yield* addCsv("jurnal", () => [
    ["id", "kind", "event", "source_kind", "source_id", "business_date", "period", "posted_at"],
    ...snapshot.journal_entries.map((j) => [j.id, j.kind, j.event, j.source_kind, j.source_id, j.business_date, j.period, j.posted_at]),
  ]);

  yield* addCsv("baris_jurnal", () => [
    ["id", "entry_id", "account_id", "branch_id", "debit", "credit"],
    ...snapshot.journal_lines.map((jl) => [jl.id, jl.entry_id, jl.account_id, jl.branch_id, s(jl.debit), s(jl.credit)]),
  ]);

  yield* addCsv("lead", () => [
    ["id", "branch_id", "source", "patient_id", "contact_name", "contact_phone", "stage", "created_at"],
    ...snapshot.leads.map((l) => [
      l.id,
      l.branch_id,
      l.source,
      l.patient_id,
      requireDecrypt(opts.kekRing, keys, EXPORT_DECRYPT_PURPOSES.leadContact, l.contact_name_enc),
      l.contact_phone,
      l.stage,
      l.created_at,
    ]),
  ]);

  yield* addCsv("percakapan", () => [
    ["id", "branch_id", "patient_id", "contact_wa_id", "contact_name", "state", "last_inbound_at", "created_at"],
    ...snapshot.conversations.map((c) => [
      c.id,
      c.branch_id,
      c.patient_id,
      c.contact_wa_id,
      requireDecrypt(opts.kekRing, keys, EXPORT_DECRYPT_PURPOSES.conversationContact, c.contact_name_enc),
      c.state,
      c.last_inbound_at,
      c.created_at,
    ]),
  ]);

  yield* addCsv("pesan_wa", () => [
    ["id", "conversation_id", "direction", "kind", "body", "status", "created_at"],
    ...snapshot.messages.map((m) => [
      m.id,
      m.conversation_id,
      m.direction,
      m.kind,
      requireDecrypt(opts.kekRing, keys, EXPORT_DECRYPT_PURPOSES.messageBody, m.body_enc),
      m.status,
      m.created_at,
    ]),
  ]);

  // 0452: the lists that need no key and no reshaping. A column the list does not name would be lost without a word: it stops the export.
  for (const family of ROW_FAMILY_NAMES) {
    const columns: readonly string[] = ROW_FAMILIES[family];
    const rows = snapshot.rows?.[family] ?? [];
    for (const r of rows) if (Object.keys(r).length !== columns.length || !columns.every((c) => c in r)) throw new ExportRuleError("ERR_INVALID_INPUT", "export_columns");
    yield* addCsv(family, () => [[...columns], ...rows.map((r) => columns.map((c) => s(r[c])))]);
  }
  for (const c of snapshot.rows?.persetujuan_tindakan ?? []) {
    const n = patientIndex.get(String(c.patient_id));
    if (!n || !c.signature_sha256) continue;
    checkEntrySlot();
    count++;
    yield { path: signaturePath(n, String(c.id)), kind: "media", signatureOf: String(c.id), sha256: String(c.signature_sha256) };
  }
}

// Media stored in the object store (0168) reach the snapshot without bytes (export_snapshot_read encodes a null content). The worker reads them
// one at a time: fetched, decrypted and checked against the sha256 the database recorded. With no object store configured they are refused.
export async function mediaBytes(tenantId: string, sha: string, objects: ConfiguredObjects | null = configuredObjects()): Promise<Buffer> {
  if (!objects) throw new ExportRuleError("ERR_VERSION_CONFLICT", "media_bytes_missing");
  const bytes = await readMediaObject(objects.os, objects.ring, mediaObjectKey(tenantId, sha)).catch(() => {
    throw new ExportRuleError("ERR_VERSION_CONFLICT", "media_bytes_missing");
  });
  if (sha256(bytes) !== sha) throw new ExportRuleError("ERR_VERSION_CONFLICT", "media_integrity");
  return bytes;
}
