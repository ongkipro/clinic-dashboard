"use server";
// UX-1 / UX-41 ▸ Impor Data Awal server actions (PR-85, DATA-58, ARCH-10; T-128).
// Owner-only actions with ContextFields stale-context check (HYG-009 B2-1); zero raw PII in error responses.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError, runCommand } from "../../../../lib/command";
import { EncryptionUnavailableError } from "../../../../lib/keys/runtime";
import {
  applyApproved,
  approveImportBatch,
  assertImportStagingGate,
  dryRunValidateImport,
  ImportKeyUnavailableError,
  importHmacKey,
  ImportResidencyBlockedError,
  ImportSyntheticOnlyError,
  formatDryRunReconciliationCsv,
  IMPORT_ROLLBACK_REASONS,
  rollbackImportBatch,
  stageForApproval,
  type ImportBatchInput,
  type ImportRollbackReason,
  type ReconciliationSummary,
  type RowIssue,
} from "../../../../modules/import";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { ExecutorUnavailableError, executorPool, importDek } from "./executor";

export type ImportDryRunState = {
  error?: string;
  summary?: ReconciliationSummary;
  reconciliationCsv?: string;
  issues?: RowIssue[];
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;

const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");

// C-29 / DEC-138 (4): IMPORT_HMAC_SECRET only, no fallback; without it every import step refuses (never hashes with another key).
const NO_IMPORT_KEY = "Kunci impor server belum dipasang. Hubungi tim KlinikMu; tidak ada data yang diperiksa atau disimpan.";

// The pasted JSON, parsed and bounded (same rules for the dry run and the staging step).
function parsePayload(f: FormData): { error: string } | { input: Omit<ImportBatchInput, "tenantHmacKey" | "knownBranchCodes" | "knownServiceCodes"> } {
  const rawJson = str(f, "payload_json");
  if (!rawJson || rawJson.length > 5_000_000) return { error: "Tempelkan berkas JSON data awal yang valid (maksimal 5 MB)." };
  let parsed: Partial<ImportBatchInput>;
  try {
    parsed = JSON.parse(rawJson) as Partial<ImportBatchInput>;
  } catch {
    return { error: "Format JSON tidak valid. Periksa sintaks berkas sebelum uji coba." };
  }
  return {
    input: {
      sourceSystem: typeof parsed.sourceSystem === "string" && parsed.sourceSystem.trim() ? parsed.sourceSystem.trim() : "legacy_clinic_system",
      cutoverDate: typeof parsed.cutoverDate === "string" ? parsed.cutoverDate.trim() : "",
      patients: Array.isArray(parsed.patients) ? parsed.patients : [],
      packages: Array.isArray(parsed.packages) ? parsed.packages : [],
      balances: Array.isArray(parsed.balances) ? parsed.balances : [],
      receivables: Array.isArray(parsed.receivables) ? parsed.receivables : [],
      bookingDps: Array.isArray(parsed.bookingDps) ? parsed.bookingDps : [],
    },
  };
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

  const p = parsePayload(f);
  if ("error" in p) return { error: p.error, n: (prev.n ?? 0) + 1 };
  let tenantHmacKey: Buffer;
  try {
    tenantHmacKey = importHmacKey(rc.active.context.tenantId);
  } catch (e) {
    if (e instanceof ImportKeyUnavailableError) return { error: NO_IMPORT_KEY, n: (prev.n ?? 0) + 1 };
    throw e;
  }

  const c = rc.active.context;
  const { branchCodes, catalogCodes } = await withTenantContext(await appPool(), c, async (db) => {
    const bRes = await db.query<{ code: string }>(`SELECT code FROM public.branches ORDER BY code`);
    const cRes = await db.query<{ code: string }>(`SELECT code FROM public.catalog_items WHERE kind = 'service' ORDER BY code`);
    return {
      branchCodes: new Set(bRes.rows.map((r) => r.code.trim().toUpperCase())),
      catalogCodes: new Set(cRes.rows.map((r) => r.code.trim().toUpperCase())),
    };
  });

  const result = dryRunValidateImport({
    ...p.input,
    tenantHmacKey,
    knownBranchCodes: branchCodes,
    knownServiceCodes: catalogCodes,
  });

  if (!result.ok) {
    return { issues: result.issues, error: `Ditemukan ${result.issues.length} kesalahan validasi pada data awal.`, n: (prev.n ?? 0) + 1 };
  }

  return {
    summary: result.summary,
    reconciliationCsv: formatDryRunReconciliationCsv(result.summary),
    n: (prev.n ?? 0) + 1,
  };
}

export type StageBatchState = { error?: string; ok?: string; n?: number };
export type ApplyBatchState = { error?: string; ok?: string; n?: number };

// A refusal from the executor path, as one line for the Owner (never the raw database text: it may name data).
function executorRefusal(e: unknown, what: "simpan" | "terapkan"): string {
  const msg = (e as { message?: string }).message ?? "";
  if (e instanceof ExecutorUnavailableError) return "Penyimpanan impor belum dikonfigurasi di server. Hubungi tim KlinikMu.";
  if (e instanceof ImportKeyUnavailableError) return NO_IMPORT_KEY;
  if (e instanceof EncryptionUnavailableError) return "Kunci enkripsi server belum dipasang. Hubungi tim KlinikMu.";
  if (e instanceof ImportSyntheticOnlyError) return "Di lingkungan ini hanya data contoh (sintetis) yang boleh disimpan. Centang pernyataan data sintetis.";
  if (e instanceof ImportResidencyBlockedError || msg.includes("real_patient_gate")) return "Prasyarat kepatuhan dan lokasi data belum lengkap; lihat daftar di atas.";
  if (/role may not create tenant data keys/.test(msg)) return "Kunci data klinik belum dibuat. Hubungi tim KlinikMu sebelum menyimpan batch.";
  if (/^ERR_FORBIDDEN/.test(msg)) return "Hanya Owner klinik yang aktif yang dapat melakukan ini.";
  if (/^ERR_INVALID_INPUT|^ERR_NOT_FOUND/.test(msg)) return "Data berubah atau tidak lolos pemeriksaan ulang. Jalankan uji coba lagi.";
  if (/^ERR_IDEMPOTENCY_CONFLICT/.test(msg)) return "Data ini berbeda dari batch yang sudah tersimpan dengan kunci simpan yang sama, jadi tidak ada yang disimpan. Muat ulang halaman, jalankan uji coba lagi, lalu simpan.";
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
  if (!UUID.test(commandKey)) return { error: "Formulir kedaluwarsa. Muat ulang halaman.", n };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked" || rc.active.context.actingRole !== "owner") return { error: "Hanya Owner klinik yang dapat menyimpan batch impor.", n };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n };
  const c = rc.active.context;
  if (!c.staffId) return { error: "Hanya Owner klinik yang dapat menyimpan batch impor.", n };
  const p = parsePayload(f);
  if ("error" in p) return { error: p.error, n };
  let dek: Buffer | undefined; // review m5: zeroed in finally, success or refusal
  try {
    const tenantHmacKey = importHmacKey(c.tenantId);
    const synthetic = f.get("synthetic") === "on";
    const { branchIdByCode, key } = await withTenantContext(await appPool(), c, async (db) => {
      await assertImportStagingGate(db, { synthetic });
      const b = await db.query<{ id: string; code: string }>(`SELECT id, code FROM public.branches ORDER BY code`);
      return { branchIdByCode: new Map(b.rows.map((r) => [r.code, r.id])), key: await importDek(db, c.tenantId) };
    });
    dek = key.dek;
    const staged = await stageForApproval(await executorPool(), {
      tenantId: c.tenantId, actorStaffId: c.staffId, tenantHmacKey, dek: key.dek, dekVersion: key.version, branchIdByCode, input: p.input, commandKey,
    });
    revalidatePath("/pasien/impor");
    if (staged.replayed) return { ok: `Batch ${staged.rowCount} baris ini sudah tersimpan sebelumnya; tidak ada batch baru. Lihat statusnya di Riwayat Batch Impor.`, n };
    return { ok: `Batch ${staged.rowCount} baris disimpan dan menunggu persetujuan Owner di Riwayat Batch Impor.`, n };
  } catch (e) {
    const error = executorRefusal(e, "simpan");
    return { error, n: error === STAGE_UNKNOWN ? (prev.n ?? 0) : n };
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
    return { error: "Parameter batch tidak valid. Muat ulang halaman.", n };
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
    return { error: "Parameter persetujuan batch tidak valid. Muat ulang halaman.", n: (prev.n ?? 0) + 1 };
  }

  try {
    await withTenantContext(await appPool(), rc.active.context, (db) =>
      approveImportBatch(db, batchId, revision, manifestSha),
    );
    revalidatePath("/pasien/impor");
    return { ok: "Batch disetujui. Tekan \"Terapkan Batch\" pada baris yang sama untuk memasukkan datanya.", n: (prev.n ?? 0) + 1 };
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
    return { error: "Pilih alasan pembatalan yang valid dan coba lagi.", n: (prev.n ?? 0) + 1 };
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
    return { ok: "Batch impor dibatalkan secara append-only dan jurnal pembalik diterbitkan.", n: (prev.n ?? 0) + 1 };
  } catch (e) {
    // Review F7: a database refusal arrives as a raw `ERR_*:` error (not a CommandError); it is a known answer, not an unknown outcome.
    const refusal = e instanceof CommandError || /^ERR_[A-Z_]+:/.test((e as { message?: string })?.message ?? "");
    if (e instanceof CommandError && e.code === "ERR_IDEMPOTENCY_CONFLICT") {
      return { error: "Permintaan ini sudah dikirim dengan alasan lain. Muat ulang halaman untuk memeriksa status.", n: (prev.n ?? 0) + 1 };
    }
    if (refusal) {
      return { error: "Batch tidak dapat dibatalkan (periode terkunci, jurnal sudah diekspor, atau status berubah).", n: (prev.n ?? 0) + 1 };
    }
    return { error: "Pembatalan belum pasti tersimpan. Kirim ulang untuk memastikan, atau muat ulang halaman untuk memeriksa status.", n: (prev.n ?? 0) + 1, keep: true };
  }
}
