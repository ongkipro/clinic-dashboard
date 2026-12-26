// Tenant export pure core (PR-52, UX-32, TEN-18, RATE-5, SEC-5; T-122).
// Closes Findings #2, #3, #4, #5, #6, #7 of t122/PLAN-REVIEW-codex-panel3.md:
// - Consumes real HYG-026 branded StepUp type from src/auth/server.ts (never forgeable object literals).
// - Canonical manifest binds (version, tenantId, exportId, generation, completedAt, files[]) deterministically.
// - Release verification checks sha256(manifest_json) === manifest_sha256, rejects duplicate paths,
//   missing/extra files, kind mismatches, and byte/hash tampering 1-to-1 before streaming a single byte.
// - Ceilings enforced before buffering: MAX_FILE_BYTES per file, MAX_ENTRIES, and MAX_TOTAL_BYTES for what stays in the database or in memory;
//   an export in the object store has no total (0452): built, stored and downloaded one file at a time.
// - Decoupled purge plan: ready past expires_at -> expired+purged; failed past requested_at+24h -> purged keeping failed+error_code.
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import type { StepUp } from "../../auth/server";
import { CommandError, type ErrorCode } from "../../lib/command";
import { EXPIRY_MS, EXPORTABLE_STATES, expiresAt, type ExportState } from "./state";

export * from "./state";
export type { StepUp };

export const RATE = { requests: 5, windowMs: 5 * 60 * 1000 } as const; // RATE-5: <= 5 per 5 min per user
export const MANIFEST_PATH = "manifest.json";
export const MAX_ATTEMPTS = 3;
export const MAX_FILE_BYTES = 20 * 1024 * 1024; // 20 MiB; a longer list goes on in "<name>-2.csv"
export const MAX_TOTAL_BYTES = 256 * 1024 * 1024; // 256 MiB: without an object store the files are bytea in the database, and up to here a download is checked whole
export const MAX_ENTRIES = 200_000; // export_finish refuses more (0452)

export const FILE_KINDS = ["fhir", "pdf", "csv", "media"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export type ExportFile = { path: string; kind: FileKind; bytes: Uint8Array };
export type ManifestEntry = { path: string; kind: FileKind; sha256: string; size: number };
export type Manifest = {
  version: 1;
  tenantId: string;
  exportId: string;
  generation: number;
  completedAt: string;
  files: ManifestEntry[];
};

export class ExportRuleError extends CommandError {
  constructor(code: ErrorCode, readonly reason: string) {
    super(code);
    this.message = `${code}: ${reason}`;
  }
}

export const sha256 = (b: Uint8Array | string): string =>
  createHash("sha256").update(typeof b === "string" ? Buffer.from(b, "utf8") : b).digest("hex");

const PATH = /^[A-Za-z0-9_][A-Za-z0-9_.-]*(\/[A-Za-z0-9_][A-Za-z0-9_.-]*)*$/;
const HEX64 = /^[0-9a-f]{64}$/;

export function safePath(p: string): boolean {
  return p.length <= 200 && PATH.test(p) && !p.split("/").some((s) => s === "." || s === "..") && p !== MANIFEST_PATH;
}

export function assertPilotCeilings(files: readonly { path: string; bytes: Uint8Array }[]): void {
  if (files.length > MAX_ENTRIES) {
    throw new ExportRuleError("ERR_INVALID_INPUT", "export_too_many_entries");
  }
  let total = 0;
  for (const f of files) {
    if (f.bytes.byteLength > MAX_FILE_BYTES) {
      throw new ExportRuleError("ERR_INVALID_INPUT", "export_file_too_large");
    }
    total += f.bytes.byteLength;
    if (total > MAX_TOTAL_BYTES) {
      throw new ExportRuleError("ERR_INVALID_INPUT", "export_total_too_large");
    }
  }
}

export function buildManifest(o: {
  tenantId: string;
  exportId: string;
  generation: number;
  completedAt: Date;
  files: readonly ExportFile[];
}): Manifest {
  assertPilotCeilings(o.files);
  return manifestOf({ ...o, entries: o.files.map((f) => ({ path: f.path, kind: f.kind, sha256: sha256(f.bytes), size: f.bytes.byteLength })) });
}

/** The manifest of files that are already stored: nothing but their names, sizes and hashes in memory. */
export function manifestOf(o: { tenantId: string; exportId: string; generation: number; completedAt: Date; entries: readonly ManifestEntry[] }): Manifest {
  if (!Number.isInteger(o.generation) || o.generation < 1) {
    throw new ExportRuleError("ERR_INVALID_INPUT", "generation");
  }
  if (o.entries.length > MAX_ENTRIES) throw new ExportRuleError("ERR_INVALID_INPUT", "export_too_many_entries");
  const seen = new Set<string>();
  for (const f of o.entries) {
    if (!safePath(f.path)) throw new ExportRuleError("ERR_INVALID_INPUT", "invalid_path");
    if (!FILE_KINDS.includes(f.kind)) throw new ExportRuleError("ERR_INVALID_INPUT", "kind");
    if (seen.has(f.path)) throw new ExportRuleError("ERR_INVALID_INPUT", "duplicate_path");
    seen.add(f.path);
  }
  const files = [...o.entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    version: 1,
    tenantId: o.tenantId,
    exportId: o.exportId,
    generation: o.generation,
    completedAt: o.completedAt.toISOString(),
    files,
  };
}

export function manifestJsonString(m: Manifest): string {
  const head = `{"version":1,"tenantId":${JSON.stringify(m.tenantId)},"exportId":${JSON.stringify(m.exportId)},"generation":${m.generation},"completedAt":${JSON.stringify(m.completedAt)},"files":[`;
  const rows = m.files.map((f) => `{"path":${JSON.stringify(f.path)},"kind":${JSON.stringify(f.kind)},"sha256":"${f.sha256}","size":${f.size}}`);
  return `${head}\n${rows.join(",\n")}\n]}\n`;
}

export function manifestBytes(m: Manifest): Uint8Array {
  return new TextEncoder().encode(manifestJsonString(m));
}

// Validates persisted manifest_json against persisted manifest_sha256 and expected tenant/export/generation (Finding #6).
export function parseVerifiedManifest(
  rawJson: string,
  expectedSha256: string,
  expected: { tenantId: string; exportId: string; generation: number },
): Manifest {
  if (!HEX64.test(expectedSha256) || sha256(rawJson) !== expectedSha256) {
    throw new ExportRuleError("ERR_VERSION_CONFLICT", "manifest_hash_mismatch");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new ExportRuleError("ERR_VERSION_CONFLICT", "manifest_invalid_json");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ExportRuleError("ERR_VERSION_CONFLICT", "manifest_invalid_shape");
  }
  const o = parsed as Record<string, unknown>;
  if (
    o.version !== 1 ||
    o.tenantId !== expected.tenantId ||
    o.exportId !== expected.exportId ||
    o.generation !== expected.generation ||
    typeof o.completedAt !== "string" ||
    Number.isNaN(Date.parse(o.completedAt)) ||
    !Array.isArray(o.files)
  ) {
    throw new ExportRuleError("ERR_VERSION_CONFLICT", "manifest_identity_mismatch");
  }
  const seen = new Set<string>();
  const entries: ManifestEntry[] = [];
  for (const item of o.files) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new ExportRuleError("ERR_VERSION_CONFLICT", "manifest_entry_invalid");
    }
    const e = item as Record<string, unknown>;
    if (
      typeof e.path !== "string" ||
      !safePath(e.path) ||
      seen.has(e.path) ||
      typeof e.kind !== "string" ||
      !(FILE_KINDS as readonly string[]).includes(e.kind) ||
      typeof e.sha256 !== "string" ||
      !HEX64.test(e.sha256) ||
      typeof e.size !== "number" ||
      !Number.isSafeInteger(e.size) ||
      e.size < 0 ||
      e.size > MAX_FILE_BYTES
    ) {
      throw new ExportRuleError("ERR_VERSION_CONFLICT", "manifest_entry_invalid");
    }
    seen.add(e.path);
    entries.push({ path: e.path, kind: e.kind as FileKind, sha256: e.sha256, size: e.size });
  }
  const m: Manifest = {
    version: 1,
    tenantId: expected.tenantId,
    exportId: expected.exportId,
    generation: expected.generation,
    completedAt: o.completedAt,
    files: entries,
  };
  if (manifestJsonString(m) !== rawJson) {
    throw new ExportRuleError("ERR_VERSION_CONFLICT", "manifest_non_canonical");
  }
  return m;
}

// Strict 1-to-1 verification of loaded file rows against the persisted verified manifest (Finding #6):
// catches missing rows, extra rows, duplicate paths, kind mismatch, size mismatch, and byte/hash tampering.
export function verifyManifest(m: Manifest, files: readonly ExportFile[]): string[] {
  const out: string[] = [];
  const byPath = new Map<string, ExportFile>();
  for (const f of files) {
    if (byPath.has(f.path)) {
      out.push(`duplicate ${f.path}`);
    } else {
      byPath.set(f.path, f);
    }
  }
  for (const e of m.files) {
    const f = byPath.get(e.path);
    if (!f) {
      out.push(`missing ${e.path}`);
    } else {
      if (f.kind !== e.kind) out.push(`kind_mismatch ${e.path}`);
      if (f.bytes.byteLength !== e.size || sha256(f.bytes) !== e.sha256) out.push(`changed ${e.path}`);
    }
    byPath.delete(e.path);
  }
  for (const p of byPath.keys()) out.push(`unlisted ${p}`);
  return out;
}

export type PurgeCandidate = {
  id: string;
  state: ExportState;
  completedAt: Date | null;
  requestedAt: Date;
  purgedAt: Date | null;
};

// Finding #5: ready exports past expires_at transition to expired+purged; failed exports past requestedAt+24h
// keep state='failed'+error_code and stamp purged_at while nulling staged bytes.
export function purgePlan(rows: readonly PurgeCandidate[], now: Date): { expireReady: string[]; purgeFailed: string[] } {
  const expireReady: string[] = [];
  const purgeFailed: string[] = [];
  for (const r of rows) {
    if (r.purgedAt !== null) continue;
    if (r.state === "ready" && r.completedAt !== null && now.getTime() >= expiresAt(r.completedAt).getTime()) {
      expireReady.push(r.id);
    } else if (r.state === "failed" && now.getTime() >= r.requestedAt.getTime() + EXPIRY_MS) {
      purgeFailed.push(r.id);
    }
  }
  expireReady.sort();
  purgeFailed.sort();
  return { expireReady, purgeFailed };
}

export type RequestCheck = {
  actingRole: string;
  stepUp: StepUp | null;
  now: Date;
  myRecent: Date[];
  tenantInFlight: number;
  tenantState: string;
};

export function checkRequest(c: RequestCheck): void {
  if (c.actingRole !== "owner") throw new ExportRuleError("ERR_FORBIDDEN", "owner_only");
  if (c.stepUp?.verified !== true) throw new ExportRuleError("ERR_FORBIDDEN", "step_up_required");
  if (!(EXPORTABLE_STATES as readonly string[]).includes(c.tenantState)) {
    throw new ExportRuleError("ERR_VERSION_CONFLICT", `tenant_${c.tenantState}`);
  }
  const since = c.now.getTime() - RATE.windowMs;
  if (c.myRecent.filter((t) => t.getTime() > since).length >= RATE.requests) {
    throw new ExportRuleError("ERR_RATE_LIMITED", "exports");
  }
  if (c.tenantInFlight > 0) throw new ExportRuleError("ERR_VERSION_CONFLICT", "export_in_progress");
}

// Store-only ZIP (zero dependency; CRC-32 from node:zlib). One file is at most MAX_FILE_BYTES; an archive with more than 65,535 files or 4 GiB gets
// the ZIP64 records (APPNOTE 4.3.14, 4.3.15, 4.5.3), which Windows, macOS and every current unzip read.
const U32 = 0xffffffff;
const ZIP64_OFFSET = 12;
type ZipClock = { time: number; date: number };
const zipClock = (at: Date): ZipClock => ({
  time: ((at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | Math.floor(at.getUTCSeconds() / 2)) & 0xffff,
  date: (((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate()) & 0xffff,
});
function zipEntry(path: string, data: Buffer, offset: number, at: ZipClock): { local: Buffer; central: Buffer } {
  const name = Buffer.from(path, "utf8");
  const crc = crc32(data) >>> 0;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6);
  local.writeUInt16LE(at.time, 10);
  local.writeUInt16LE(at.date, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.byteLength, 18);
  local.writeUInt32LE(data.byteLength, 22);
  local.writeUInt16LE(name.byteLength, 26);
  const far = offset >= U32;
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(far ? 45 : 20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(at.time, 12);
  central.writeUInt16LE(at.date, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.byteLength, 20);
  central.writeUInt32LE(data.byteLength, 24);
  central.writeUInt16LE(name.byteLength, 28);
  central.writeUInt16LE(far ? ZIP64_OFFSET : 0, 30);
  central.writeUInt32LE(far ? U32 : offset, 42);
  const extra = Buffer.alloc(far ? ZIP64_OFFSET : 0);
  if (far) {
    extra.writeUInt16LE(1, 0);
    extra.writeUInt16LE(8, 2);
    extra.writeBigUInt64LE(BigInt(offset), 4);
  }
  return { local: Buffer.concat([local, name]), central: Buffer.concat([central, name, extra]) };
}
function zipEnd(count: number, cdSize: number, cdOffset: number): Buffer {
  const big = count >= 0xffff || cdSize >= U32 || cdOffset >= U32;
  const wide = Buffer.alloc(big ? 76 : 0);
  if (big) {
    wide.writeUInt32LE(0x06064b50, 0);
    wide.writeBigUInt64LE(BigInt(44), 4);
    wide.writeUInt16LE(45, 12);
    wide.writeUInt16LE(45, 14);
    wide.writeBigUInt64LE(BigInt(count), 24);
    wide.writeBigUInt64LE(BigInt(count), 32);
    wide.writeBigUInt64LE(BigInt(cdSize), 40);
    wide.writeBigUInt64LE(BigInt(cdOffset), 48);
    wide.writeUInt32LE(0x07064b50, 56);
    wide.writeBigUInt64LE(BigInt(cdOffset + cdSize), 64);
    wide.writeUInt32LE(1, 72);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Math.min(count, 0xffff), 8);
  end.writeUInt16LE(Math.min(count, 0xffff), 10);
  end.writeUInt32LE(Math.min(cdSize, U32), 12);
  end.writeUInt32LE(Math.min(cdOffset, U32), 16);
  return Buffer.concat([wide, end]);
}

export function zipStore(files: readonly { path: string; bytes: Uint8Array }[], at: Date): Uint8Array {
  const clock = zipClock(at);
  const parts: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const data = Buffer.from(f.bytes);
    const e = zipEntry(f.path, data, offset, clock);
    parts.push(e.local, data);
    centrals.push(e.central);
    offset += e.local.byteLength + data.byteLength;
  }
  const cd = Buffer.concat(centrals);
  return new Uint8Array(Buffer.concat([...parts, cd, zipEnd(files.length, cd.byteLength, offset)]));
}

/** The archive piece by piece, one file in memory at a time. Each file is held against the manifest before a byte of it leaves; one that does not
 *  fit ends the download in an error, and the browser keeps nothing. */
export async function* zipPieces(m: Manifest, load: (path: string) => Promise<Uint8Array>, at: Date): AsyncGenerator<Uint8Array> {
  const clock = zipClock(at);
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of [null, ...m.files]) {
    const data = Buffer.from(e ? await load(e.path) : manifestBytes(m));
    if (e && (data.byteLength !== e.size || sha256(data) !== e.sha256)) throw new ExportRuleError("ERR_VERSION_CONFLICT", "manifest_integrity:changed");
    const z = zipEntry(e ? e.path : MANIFEST_PATH, data, offset, clock);
    centrals.push(z.central);
    offset += z.local.byteLength + data.byteLength;
    yield z.local;
    yield data;
  }
  const cd = Buffer.concat(centrals);
  yield cd;
  yield zipEnd(centrals.length, cd.byteLength, offset);
}
/** The exact length of zipPieces, known before the first file is read. */
export function zipSize(m: Manifest): number {
  let offset = 0;
  let cd = 0;
  for (const e of [{ path: MANIFEST_PATH, size: manifestBytes(m).byteLength }, ...m.files]) {
    const name = Buffer.byteLength(e.path);
    cd += 46 + name + (offset >= U32 ? ZIP64_OFFSET : 0);
    offset += 30 + name + e.size;
  }
  return offset + cd + zipEnd(m.files.length + 1, cd, offset).byteLength;
}

export function exportZip(m: Manifest, files: readonly ExportFile[], at: Date): Uint8Array {
  assertPilotCeilings(files);
  const bad = verifyManifest(m, files);
  if (bad.length) throw new ExportRuleError("ERR_VERSION_CONFLICT", `manifest:${bad[0]}`);
  const byPath = new Map(files.map((f) => [f.path, f]));
  return zipStore(
    [
      { path: MANIFEST_PATH, bytes: manifestBytes(m) },
      ...m.files.map((e) => ({ path: e.path, bytes: byPath.get(e.path)!.bytes })),
    ],
    at,
  );
}

export function unzipStore(zip: Uint8Array): Map<string, Uint8Array> {
  const b = Buffer.from(zip);
  const out = new Map<string, Uint8Array>();
  const eocd = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new ExportRuleError("ERR_INVALID_INPUT", "not_a_zip");
  let p = b.readUInt32LE(eocd + 16);
  for (let i = 0; i < b.readUInt16LE(eocd + 10); i++) {
    if (b.readUInt32LE(p) !== 0x02014b50) throw new ExportRuleError("ERR_INVALID_INPUT", "central");
    const crc = b.readUInt32LE(p + 16);
    const size = b.readUInt32LE(p + 24);
    const nlen = b.readUInt16LE(p + 28);
    const xlen = b.readUInt16LE(p + 30);
    const clen = b.readUInt16LE(p + 32);
    const lo = b.readUInt32LE(p + 42);
    const name = b.subarray(p + 46, p + 46 + nlen).toString("utf8");
    const start = lo + 30 + b.readUInt16LE(lo + 26) + b.readUInt16LE(lo + 28);
    const data = b.subarray(start, start + size);
    if ((crc32(data) >>> 0) !== crc) throw new ExportRuleError("ERR_INVALID_INPUT", `crc ${name}`);
    out.set(name, new Uint8Array(data));
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

// Canonical relative POSIX archive layout (opaque patient index; never patient name or MRN in paths).
export const fhirPath = (n: number): string => `fhir/pasien-${String(n).padStart(5, "0")}.json`;
export const pdfPath = (n: number, version: number, recordId: string): string =>
  `rekam-medis/pasien-${String(n).padStart(5, "0")}/rekam-${recordId}-v${version}.pdf`;
export const mediaPath = (n: number, mediaId: string, ext: string): string =>
  `media/pasien-${String(n).padStart(5, "0")}/media-${mediaId}.${ext.replace(/[^a-z0-9]/gi, "").toLowerCase() || "bin"}`;
export const signaturePath = (n: number, consentId: string): string => `media/pasien-${String(n).padStart(5, "0")}/tanda-tangan-${consentId}.png`;
export const csvPath = (family: string, part = 1): string => `csv/${family}${part > 1 ? `-${part}` : ""}.csv`;

/** The lists that public.export_rows (0452) reads, each with its columns in the order of the CSV. */
export const ROW_FAMILIES = {
  cabang: [
    "id", "code", "name", "timezone", "address", "whatsapp_number", "licence_number",
  ],
  staf: [
    "id", "name", "roles", "created_at",
  ],
  katalog: [
    "catalog_version_id", "item_id", "kind", "code", "version", "state", "name", "category", "normal_price", "created_at",
  ],
  janji_temu: [
    "id", "branch_id", "patient_id", "catalog_version_id", "performer_staff_id", "starts_at", "ends_at", "state", "state_reason", "state_changed_at",
    "rescheduled_to", "channel", "source", "campaign", "note", "created_as", "created_at",
  ],
  persetujuan_data: [
    "id", "patient_id", "purpose", "text_version", "text", "granted_at", "granted_by", "granted_as", "grant_channel", "withdrawn_at", "withdrawn_by",
    "withdrawn_as", "withdraw_channel", "withdraw_reason",
  ],
  persetujuan_tindakan: [
    "id", "branch_id", "patient_id", "visit_id", "examination_id", "version", "state", "signer", "guardian_name", "guardian_relation", "captured_by",
    "captured_as", "captured_at", "consent_text", "content_hash", "signature_sha256", "superseded_at", "superseded_by_id", "withdrawn_at",
    "withdrawn_by", "withdrawn_as", "withdraw_reason", "refuse_reason",
  ],
  keterangan_pasien: [
    "id", "branch_id", "patient_id", "visit_id", "kind", "value", "provenance", "reported_by", "reported_as", "reported_at", "decision",
    "corrected_value", "clear_reason", "decided_by", "decided_at",
  ],
  alat_tindakan: [
    "id", "execution_id", "branch_id", "patient_id", "visit_id", "device", "device_type", "area", "settings", "corrects", "recorded_by",
    "recorded_as", "recorded_at",
  ],
  resep: [
    "prescription_id", "branch_id", "visit_id", "patient_id", "prescriber", "state", "is_acute", "signed_at", "valid_until", "weight_kg",
    "created_at", "item_id", "item", "signa", "quantity", "repeats", "supply_days", "external_use", "removed_at",
  ],
  keluhan: [
    "id", "branch_id", "patient_id", "visit_id", "kind", "source", "triage", "category", "summary", "state", "due_at", "assigned_to", "reported_by",
    "created_at", "resolved_at", "resolved_by", "resolution_outcome", "resolution_note",
  ],
  insiden: [
    "id", "branch_id", "classification", "occurred_at", "patient_id", "visit_id", "execution_id", "complaint_id", "summary", "immediate_response",
    "state", "reported_by", "reported_at", "investigation", "root_cause", "investigated_at", "corrective_action", "report_recipient", "submitted_at",
    "submission_ref", "closed_at",
  ],
  stok: [
    "batch_id", "branch_id", "item_id", "item", "unit", "batch_no", "expiry", "quantity", "state", "hold_reason", "received_at",
  ],
  mutasi_stok: [
    "id", "branch_id", "item_id", "batch_id", "kind", "quantity", "balance_after", "reason", "source_kind", "source_id", "created_by", "created_as",
    "created_at",
  ],
  // 0514: what came along from the system before this one, the attendance with its corrections, uang duduk and the typed lines of every pay sheet
  riwayat_sistem_lama: ["id", "patient_id", "kind", "branch_id", "on", "treatment", "performer", "visit_count", "note", "import_state"],
  kehadiran: ["id", "attendance_id", "branch_id", "staff_id", "work_date", "came_at", "left_at", "reason", "entered_by", "entered_as", "entered_at"],
  bayaran: [
    "id", "sheet_id", "period", "state", "paid_at", "staff_id", "branch_id", "kind", "for_period", "shifts", "amount", "reason", "entered_by", "entered_at",
    "voided_at",
  ],
} as const satisfies Record<string, readonly string[]>;
export type RowFamily = keyof typeof ROW_FAMILIES;
export const ROW_FAMILY_NAMES = Object.keys(ROW_FAMILIES) as RowFamily[];
