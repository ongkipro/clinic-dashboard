"use server";
// UX-1 / UX-41 ▸ Impor Data Awal server actions (PR-85, DATA-58, ARCH-10; T-128).
// Owner-only actions with ContextFields stale-context check (HYG-009 B2-1); zero raw PII in error responses.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError, runCommand } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { EncryptionUnavailableError } from "../../../../lib/keys/runtime";
import {
  applyApproved,
  approveImportBatch,
  assertImportStagingGate,
  checkOpeningAppointments,
  dryRunValidateImport,
  ImportKeyUnavailableError,
  importHmacKey,
  knownImportedPatients,
  ImportResidencyBlockedError,
  ImportSyntheticOnlyError,
  formatDryRunReconciliationCsv,
  IMPORT_ROLLBACK_REASONS,
  rollbackImportBatch,
  stageForApproval,
  type ImportBatchInput,
  type ImportEntityKind,
  type ImportRollbackReason,
  type ReconciliationSummary,
} from "../../../../modules/import";
import { type OpeningIssue, readOpeningSheets } from "../../../../modules/import/opening-sheet";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { ExecutorUnavailableError, executorPool, importDek } from "./executor";
import { NOT_READ, unsure } from "../../../../lib/unsure";

export type ImportDryRunState = {
  error?: string;
  summary?: ReconciliationSummary;
  reconciliationCsv?: string;
  packageRows?: number; // rows of the file Sisa Paket: several may be one package
  issues?: OpeningIssue[];
  n?: number;
};

export type ApproveBatchState = {
  error?: string;
  ok?: string;
  n?: number;
};

export type RollbackBatchState = {
  error?: string;
  ok?: string;
  n?: number;
  keep?: boolean; // unknown outcome: the form keeps its idempotency key so a resend replays
};

const SHA256 = /^[0-9a-f]{64}$/;


// C-29 / DEC-138 (4): IMPORT_HMAC_SECRET only, no fallback; without it every import step refuses (never hashes with another key).
const NO_IMPORT_KEY = "Impor belum disiapkan untuk klinik ini. Tidak ada data yang diperiksa atau disimpan. Hubungi KlinikMu.";

// The chosen CSV files, read into one batch (same rules for the dry run and the staging step; owner question 20: no pasted JSON).
const NOTHING_READ = "Ada berkas yang belum bisa dibaca. Perbaiki berkasnya, lalu pilih lagi.";
function readBatch(f: FormData): { issues: OpeningIssue[]; error: string } | { input: Omit<ImportBatchInput, "tenantHmacKey" | "knownBranchCodes" | "knownServiceCodes">; rowNoOf: (entity: ImportEntityKind, n: number) => number } {
  const r = readOpeningSheets((field) => str(f, field));
  if (!r.ok) return { issues: r.issues, error: NOTHING_READ };
  return { input: { sourceSystem: "legacy_clinic_system", cutoverDate: str(f, "cutover"), ...r.rows }, rowNoOf: r.rowNoOf };
}

export async function dryRunImportAction(prev: ImportDryRunState, f: FormData): Promise<ImportDryRunState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked" || rc.active.context.actingRole !== "owner") {
    return { error: "Hanya Owner klinik yang dapat menjalankan uji coba impor data awal.", n: (prev.n ?? 0) + 1 };
  }
  if (staleContext(f, rc.active.context)) {
    return { error: STALE_CONTEXT, n: (prev.n ?? 0) + 1 };
  }

  const p = readBatch(f);
  if ("error" in p) return { error: p.error, issues: p.issues, n: (prev.n ?? 0) + 1 };
  let tenantHmacKey: Buffer;
  try {
    tenantHmacKey = importHmacKey(rc.active.context.tenantId);
  } catch (e) {
    if (e instanceof ImportKeyUnavailableError) return { error: NO_IMPORT_KEY, n: (prev.n ?? 0) + 1 };
    return { error: unsure("pasien/impor", e, NOT_READ), n: (prev.n ?? 0) + 1 };
  }

  const c = rc.active.context;
  const known = await withTenantContext(await appPool(), c, async (db) => {
    const bRes = await db.query<{ code: string }>(`SELECT code FROM public.branches ORDER BY code`);
    const cRes = await db.query<{ code: string }>(`SELECT code FROM public.catalog_items WHERE kind = 'service' ORDER BY code`);
    return {
      branchCodes: new Set(bRes.rows.map((r) => r.code.trim().toUpperCase())),
      catalogCodes: new Set(cRes.rows.map((r) => r.code.trim().toUpperCase())),
    };
  }).catch((e) => unsure("pasien/impor", e, NOT_READ));
  if (typeof known === "string") return { error: known, n: (prev.n ?? 0) + 1 };
  const { branchCodes, catalogCodes } = known;

  const earlier = await withTenantContext(await appPool(), c, (db) => knownImportedPatients(db, tenantHmacKey, p.input)).catch((e) => unsure("pasien/impor", e, NOT_READ));
  if (typeof earlier === "string") return { error: earlier, n: (prev.n ?? 0) + 1 };
  const result = dryRunValidateImport({
    ...p.input,
    existingPatientExternalIds: earlier,
    tenantHmacKey,
    knownBranchCodes: branchCodes,
    knownServiceCodes: catalogCodes,
  });

  if (!result.ok) {
    // Row numbers of the person's own files.
    const issues = result.issues.map((i) => ({ ...i, rowNo: p.rowNoOf(i.entity, i.rowNo) }));
    return { issues, error: `Ditemukan ${issues.length} masalah pada data awal. Perbaiki di berkasnya, lalu pilih lagi.`, n: (prev.n ?? 0) + 1 };
  }

  // The book of today decides about the sheet Janji: tried in the database and undone.
  const clashes = await withTenantContext(await appPool(), c, (db) => checkOpeningAppointments(db, tenantHmacKey, p.input.sourceSystem, result.rows)).catch((e) => unsure("pasien/impor", e, NOT_READ));
  if (typeof clashes === "string") return { error: clashes, n: (prev.n ?? 0) + 1 };
  if (clashes.length > 0) {
    const issues = clashes.map((x) => ({ entity: "appointments" as const, rowNo: p.rowNoOf("appointments", x.row), code: x.problem, detail: x.detail }));
    return { issues, error: `${issues.length} janji belum bisa masuk ke jadwal. Ubah jam atau pelaksananya di berkas Janji, atau atur jadwalnya dulu, lalu jalankan lagi.`, n: (prev.n ?? 0) + 1 };
  }

  return {
    summary: result.summary,
    packageRows: p.input.packages.length,
    reconciliationCsv: formatDryRunReconciliationCsv(result.summary),
    n: (prev.n ?? 0) + 1,
  };
}

export type StageBatchState = { error?: string; ok?: string; n?: number };
export type ApplyBatchState = { error?: string; ok?: string; n?: number };

// A refusal from the executor path, as one line for the Owner (never the raw database text: it may name data).
function executorRefusal(e: unknown, what: "simpan" | "terapkan"): string {
  const msg = (e as { message?: string }).message ?? "";
  if (e instanceof ExecutorUnavailableError) return "Penyimpanan impor belum disiapkan. Hubungi KlinikMu.";
  if (e instanceof ImportKeyUnavailableError) return NO_IMPORT_KEY;
  if (e instanceof EncryptionUnavailableError) return "Data belum bisa disimpan dengan aman. Hubungi KlinikMu.";
  if (e instanceof ImportSyntheticOnlyError) return "Di lingkungan ini hanya data contoh yang boleh disimpan. Centang pernyataan data contoh.";
  if (e instanceof ImportResidencyBlockedError || msg.includes("real_patient_gate")) return "Syarat kepatuhan dan lokasi data belum lengkap. Lihat daftarnya di halaman ini.";
  if (/role may not create tenant data keys/.test(msg)) return "Data klinik ini belum bisa disimpan dengan aman. Hubungi KlinikMu sebelum menyimpan batch.";
  if (/^ERR_FORBIDDEN/.test(msg)) return "Hanya Owner klinik yang aktif yang dapat melakukan ini.";
  if (/^ERR_INVALID_INPUT|^ERR_NOT_FOUND/.test(msg)) return "Data berubah atau tidak lolos pemeriksaan ulang. Jalankan uji coba lagi.";
  if (/^ERR_IDEMPOTENCY_CONFLICT/.test(msg)) return "Data ini berbeda dari batch yang sudah tersimpan lewat formulir yang sama, jadi tidak ada yang disimpan. Muat ulang halaman, jalankan uji coba lagi, lalu simpan.";
  const at = /^ERR_VERSION_CONFLICT: (appointment|deposit)_row_(\d+)$/.exec(msg); // PF-3: the book changed after the dry run
  if (at) return at[1] === "appointment"
    ? `Jadwal sudah berubah: janji ke-${at[2]} di berkas Janji tidak bisa masuk lagi, jadi tidak ada data yang masuk. Atur jadwalnya, atau simpan data ini lagi dengan jam lain.`
    : `DP untuk janji ke-${at[2]} di berkas Janji tidak bisa dipasang, jadi tidak ada data yang masuk. Jalankan uji coba lagi.`;
  if (/^ERR_VERSION_CONFLICT|^ERR_INVALID_CIPHERTEXT|^ERR_INVALID_STATE|^ERR_CONFLICT/.test(msg)) return "Status batch sudah berubah. Muat ulang halaman.";
  return what === "simpan" ? STAGE_UNKNOWN : "Penerapan belum pasti selesai. Muat ulang halaman untuk memeriksa status batch.";
}
const STAGE_UNKNOWN = "Batch belum pasti tersimpan. Tekan Simpan lagi untuk mencoba ulang (batch yang sama tidak tersimpan dua kali), atau muat ulang halaman untuk memeriksa riwayat batch.";

// C-28: after a clean dry run, the Owner stores the batch for approval. The rows are validated again, sealed with the
// tenant data key and staged on the clinic_executor path; in a non-production environment only data the Owner
// declares synthetic is accepted (MIG-2), in production the real-patient gate decides (ARCH-10, re-checked in SQL).
// HYG-AUDIT-5: the form carries a per-intent key (`key`). A known answer rotates it (n + 1); an unknown outcome keeps n,
// so the form keeps its key and a retry replays the batch already staged instead of staging a second one.
export async function stageImportBatchAction(prev: StageBatchState, f: FormData): Promise<StageBatchState> {
  const n = (prev.n ?? 0) + 1;
  const commandKey = str(f, "key").toLowerCase();
  if (!UUID.test(commandKey)) return { error: "Formulir ini sudah terlalu lama terbuka. Muat ulang halaman.", n };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  // Refused before the database: the key may be the one of an unknown outcome, so n and the key stay (HYG-AUDIT-96).
  const stay = (error: string): StageBatchState => ({ error, n: prev.n ?? 0 });
  if (rc.kind === "blocked" || rc.active.context.actingRole !== "owner") return stay("Hanya Owner klinik yang dapat menyimpan batch impor.");
  if (staleContext(f, rc.active.context)) return stay(STALE_CONTEXT);
  const c = rc.active.context;
  if (!c.staffId) return stay("Hanya Owner klinik yang dapat menyimpan batch impor.");
  const p = readBatch(f);
  if ("error" in p) return stay(p.error);
  let dek: Buffer | undefined; // review m5: zeroed in finally, success or refusal
  let asked = false; // false: the gate, a key or the executor refused, and staging was never asked
  try {
    const tenantHmacKey = importHmacKey(c.tenantId);
    const synthetic = f.get("synthetic") === "on";
    const { branchIdByCode, key, earlier } = await withTenantContext(await appPool(), c, async (db) => {
      await assertImportStagingGate(db, { synthetic });
      const b = await db.query<{ id: string; code: string }>(`SELECT id, code FROM public.branches ORDER BY code`);
      return { branchIdByCode: new Map(b.rows.map((r) => [r.code, r.id])), key: await importDek(db, c.tenantId), earlier: await knownImportedPatients(db, tenantHmacKey, p.input) };
    });
    dek = key.dek;
    const executor = await executorPool();
    asked = true;
    const staged = await stageForApproval(executor, {
      tenantId: c.tenantId, actorStaffId: c.staffId, tenantHmacKey, dek: key.dek, dekVersion: key.version, branchIdByCode, input: { ...p.input, existingPatientExternalIds: earlier }, commandKey,
    });
    revalidatePath("/pasien/impor");
    if (staged.replayed) return { ok: `Batch ${staged.rowCount} baris ini sudah tersimpan sebelumnya, jadi tidak ada batch baru. Lihat statusnya di Riwayat Impor.`, n };
    return { ok: `Batch ${staged.rowCount} baris disimpan dan menunggu persetujuan Owner di Riwayat Impor.`, n };
  } catch (e) {
    const error = executorRefusal(e, "simpan");
    return { error, n: !asked || error === STAGE_UNKNOWN ? (prev.n ?? 0) : n };
  } finally {
    dek?.fill(0);
  }
}

// C-28: the Owner applies an approved batch (state-guarded in SQL: only an approved batch with this exact approved
// revision and manifest is applied, once). Same executor path and gate as staging.
export async function applyImportBatchAction(prev: ApplyBatchState, f: FormData): Promise<ApplyBatchState> {
  const n = (prev.n ?? 0) + 1;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked" || rc.active.context.actingRole !== "owner") return { error: "Hanya Owner klinik yang dapat menerapkan batch impor.", n };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n };
  const c = rc.active.context;
  if (!c.staffId) return { error: "Hanya Owner klinik yang dapat menerapkan batch impor.", n };
  const batchId = str(f, "batch_id");
  const revision = Number.parseInt(str(f, "validation_revision"), 10);
  const manifestSha = str(f, "manifest_sha256");
  if (!UUID.test(batchId) || !Number.isSafeInteger(revision) || revision < 1 || !SHA256.test(manifestSha)) {
    return { error: "Batch impor tidak ditemukan. Muat ulang halaman.", n };
  }
  let dek: Buffer | undefined; // review m5: zeroed in finally, success or refusal
  try {
    const key = await withTenantContext(await appPool(), c, (db) => importDek(db, c.tenantId));
    dek = key.dek;
    const r = await applyApproved(await executorPool(), {
      tenantId: c.tenantId, actorStaffId: c.staffId, batchId, validationRevision: revision, manifestSha256: manifestSha, dek: key.dek,
    });
    revalidatePath("/pasien/impor");
    return { ok: `Batch diterapkan: ${r.appliedCount} baris masuk${r.replayedCount ? `, ${r.replayedCount} baris sudah ada sebelumnya` : ""}.`, n };
  } catch (e) {
    return { error: executorRefusal(e, "terapkan"), n };
  } finally {
    dek?.fill(0);
  }
}

export async function approveImportBatchAction(prev: ApproveBatchState, f: FormData): Promise<ApproveBatchState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked" || rc.active.context.actingRole !== "owner") {
    return { error: "Hanya Owner klinik yang dapat menyetujui batch impor.", n: (prev.n ?? 0) + 1 };
  }
  if (staleContext(f, rc.active.context)) {
    return { error: STALE_CONTEXT, n: (prev.n ?? 0) + 1 };
  }

  const batchId = str(f, "batch_id");
  const revision = Number.parseInt(str(f, "validation_revision"), 10);
  const manifestSha = str(f, "manifest_sha256");

  if (!UUID.test(batchId) || !Number.isSafeInteger(revision) || revision < 1 || !SHA256.test(manifestSha)) {
    return { error: "Batch impor tidak ditemukan. Muat ulang halaman.", n: (prev.n ?? 0) + 1 };
  }

  try {
    await withTenantContext(await appPool(), rc.active.context, (db) =>
      approveImportBatch(db, batchId, revision, manifestSha),
    );
    revalidatePath("/pasien/impor");
    return { ok: "Batch disetujui. Tekan \"Terapkan Impor\" pada baris yang sama untuk memasukkan datanya.", n: (prev.n ?? 0) + 1 };
  } catch (e) {
    if (e instanceof CommandError) {
      return { error: "Batch tidak dapat disetujui pada status saat ini. Muat ulang halaman.", n: (prev.n ?? 0) + 1 };
    }
    return { error: "Persetujuan belum pasti tersimpan. Muat ulang halaman untuk memeriksa status.", n: (prev.n ?? 0) + 1 };
  }
}

export async function rollbackImportBatchAction(prev: RollbackBatchState, f: FormData): Promise<RollbackBatchState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked" || rc.active.context.actingRole !== "owner") {
    return { error: "Hanya Owner klinik yang dapat membatalkan batch impor.", n: (prev.n ?? 0) + 1 };
  }
  if (staleContext(f, rc.active.context)) {
    return { error: STALE_CONTEXT, n: (prev.n ?? 0) + 1 };
  }

  const batchId = str(f, "batch_id");
  const reason = str(f, "rollback_reason");
  if (!UUID.test(batchId) || !(IMPORT_ROLLBACK_REASONS as readonly string[]).includes(reason)) {
    return { error: "Pilih alasan pembatalan dari daftar.", n: (prev.n ?? 0) + 1 };
  }

  // HYG-AUDIT-22 P2: a per-intent idempotency key, so a resend after an unknown outcome replays the rollback's answer.
  const key = str(f, "key");
  if (!UUID.test(key)) return { error: STALE_CONTEXT, n: (prev.n ?? 0) + 1 };
  try {
    const out = await withTenantContext(await appPool(), rc.active.context, (db) =>
      runCommand(db, { command: "import_rollback", key, body: { batch_id: batchId, reason } }, async (c) => {
        const r = await rollbackImportBatch(c, batchId, reason as ImportRollbackReason);
        return { batchId: r.batchId, state: r.state, reversedFacts: r.reversedFacts };
      }),
    );
    if (!out.ok) throw out.error;
    revalidatePath("/pasien/impor");
    return { ok: "Batch impor dibatalkan. Jurnal pembalik sudah dibuat.", n: (prev.n ?? 0) + 1 };
  } catch (e) {
    // Review F7: a database refusal arrives as a raw `ERR_*:` error (not a CommandError); it is a known answer, not an unknown outcome.
    const refusal = e instanceof CommandError || /^ERR_[A-Z_]+:/.test((e as { message?: string })?.message ?? "");
    if (e instanceof CommandError && e.code === "ERR_IDEMPOTENCY_CONFLICT") {
      return { error: "Pembatalan ini sudah dikirim dengan alasan lain. Muat ulang halaman untuk memeriksa status.", n: (prev.n ?? 0) + 1 };
    }
    if (refusal) {
      return { error: "Batch tidak dapat dibatalkan: periodenya terkunci, jurnalnya sudah diekspor, statusnya berubah, atau pasien, paket, DP, atau janjinya sudah dipakai.", n: (prev.n ?? 0) + 1 };
    }
    return { error: "Pembatalan belum pasti tersimpan. Kirim ulang untuk memastikan, atau muat ulang halaman untuk memeriksa status.", n: (prev.n ?? 0) + 1, keep: true };
  }
}
