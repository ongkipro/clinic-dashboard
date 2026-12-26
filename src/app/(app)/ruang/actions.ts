"use server";
// Ruang Tindakan actions (UX-9, PR-14; T-064): Mulai, stage / Jeda / Lanjut, Selesai Tindakan, Bahan Tambahan and its
// cancel. Each refuses a form rendered in another context first (HYG-009 B2-1), carries the form's idempotency key
// (rotated after a known answer: n; kept after an unknown outcome so a retry replays) and lets the database decide
// authority and validity.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { giveVialReason } from "../../../modules/inventory/vials/vials";
import { cancelRequest, requestMaterials } from "../../../modules/inventory/materials/materials";
import { useFromRoom } from "../../../modules/inventory/rooms";
import { startWithReason } from "../../../modules/treatment/intervals";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import {
  advanceStage, blockersOf, finishTreatment, type MaterialLine, type Outcome, pauseTreatment, resumeTreatment, type Stage, STAGES,
} from "../../../modules/treatment/treatment";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { known } from "../kasir/retry"; // HYG-AUDIT-89 (BTN-02): the kasir rule, idempotency conflict included
import { noteDetails } from "../../../modules/treatment/note-fields";
import { keepNote, signNote } from "../../../modules/treatment/record";
import { BLOCKER_LABEL, OUTCOME_LABEL } from "./labels";
import { NOTE_REASONS } from "./record-copy";
import type { StepUp } from "../../../auth/server";
import { roomProof } from "./step-up";
import { QTY_HINT, qtyField } from "../../../modules/import/sheet";

// n counts the known answers (a new idempotency key), saved the ones that were stored (a cleared Bahan Tambahan): a refusal keeps what was filled in.
export type RoomFormState = { error?: string; ok?: string; n?: number; saved?: number; blockers?: string[] };

const QTY = /^\d{1,10}(\.\d{1,4})?$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat melakukan ini di Ruang Tindakan.",
  ERR_NOT_FOUND: "Kunjungan atau tindakan tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Tindakan sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_START_BLOCKED: "Tindakan belum dapat dimulai.",
  ERR_STOCK_INSUFFICIENT: "Jumlah bahan melebihi yang dikeluarkan untuk tindakan ini.",
  ERR_STOCK_UNFIT: "Ada bahan yang kedaluwarsa, ditarik, atau melewati batas pakai.",
};
const REASON: Record<string, string> = {
  pharmacist_issues: "Bahan ini dikeluarkan apoteker. Kirim permintaannya ke apoteker.",
  "not enough free stock in the room": "Jumlahnya melebihi yang ada di ruang ini. Kurangi, atau minta ke apoteker.",
  special_item: "Bahan ini obat khusus (narkotika/psikotropika) dan tidak dapat diminta atau dikeluarkan untuk ruang tindakan. Permintaan yang masih terbuka hanya dapat dibatalkan.",
  recalled_in_room: "Ada bahan yang ditarik untuk tindakan ini. Jangan dipakai. Kembalikan lewat Sisa Bahan, lalu minta bahan baru ke apoteker.", // 0558
  // 0217 (STOCK-07)
  vial_second_patient: "Vial ini bertanda satu pasien dan sudah dipakai untuk pasien lain. Pakai kemasan baru, atau minta dokter menulis alasannya di halaman ini.",
  tool_second_patient: "Alat ini sudah dipakai untuk pasien lain dan tidak boleh dipakai bersama. Pakai yang baru.",
  vial_disposal_pending: "Sisa vial batch ini menunggu persetujuan untuk dibuang; pakai stok tersegel atau minta bahan ke apoteker.",
  vial_lapsed: "Vial terbuka batch ini sudah lewat batas pakai dan stok tersegelnya tidak cukup. Minta apoteker mengajukan Buang Sisa Vial dan mengeluarkan bahan baru.",
  material_request_open: "Masih ada permintaan bahan yang belum dikeluarkan apoteker. Minta apoteker mengeluarkannya atau batalkan permintaannya.",
  "request issued": "Apoteker sudah mengeluarkan bahan ini; permintaan tidak dapat dibatalkan lagi.",
  "request cancelled": "Permintaan bahan ini sudah dibatalkan.",
  "request prepared": "Permintaan ini dibuat dari Siapkan Bahan, jadi tidak bisa dibatalkan. Apoteker mengeluarkan bahannya.",
};
const next = (p: RoomFormState, s: RoomFormState): RoomFormState => ({ saved: p.saved, ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-95: a refusal before the database call keeps n, so the form keeps its key (unused, or the one to keep after an
// unknown outcome); a malformed key still rotates with next (only a remount draws a valid one).
const stay = (p: RoomFormState, s: RoomFormState): RoomFormState => ({ saved: p.saved, ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? NOTE_REASONS[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("ruang", e);
};
async function run(p: RoomFormState, f: FormData, ok: string, fn: (db: Db, key: string) => Promise<unknown>, before?: () => Promise<string | null>): Promise<RoomFormState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  const no = before ? await before() : null; // the second factor, only now: a code works once
  if (no) return stay(p, { error: no });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    const b = blockersOf(e);
    if (b.length) return next(p, { error: COPY.ERR_START_BLOCKED, blockers: b.map((x) => BLOCKER_LABEL[x] ?? x) });
    // An unknown outcome may have committed: keep n so the form keeps its key and a retry replays (HYG-AUDIT-2 MINOR-4).
    if (!known(e)) return { ...p, error: message(e), ok: undefined, blockers: undefined, n: p.n ?? 0 };
    return next(p, { error: message(e) });
  }
  revalidatePath("/ruang", "layout");
  return next(p, { ok, saved: (p.saved ?? 0) + 1 });
}
const opt = (f: FormData, k: string) => (UUID.test(str(f, k)) ? str(f, k) : null);

// Mulai: the "Sebelum mulai" checklist posts the item, performer (and assistant / supervisor / room / material request)
// and the identity tick.
export async function startAction(p: RoomFormState, f: FormData): Promise<RoomFormState> {
  const visit = str(f, "visit");
  const item = str(f, "item");
  const performer = str(f, "performer");
  if (!UUID.test(visit) || !UUID.test(item)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(performer)) return stay(p, { error: "Pilih pelaksana." });
  if (str(f, "identity") !== "on") return stay(p, { error: "Konfirmasi identitas pasien terlebih dahulu." });
  const reason = str(f, "early_reason");
  if (str(f, "early") && (reason.length < 3 || reason.length > 500)) return stay(p, { error: "Tulis alasan tindakan ini lebih awal dari jarak yang disarankan (minimal 3 huruf)." });
  return run(p, f, "Tindakan dimulai.", (db, key) => startWithReason(db, key, visit, {
    planItemId: item, performerId: performer, assistantId: opt(f, "assistant"), supervisorId: opt(f, "supervisor"), roomId: opt(f, "room"),
    materialRequestId: opt(f, "request"), identityConfirmed: true,
  }, str(f, "early") ? reason : null)).then((s) => moved(s, [COPY.ERR_VERSION_CONFLICT], "Tindakan ini baru saja berubah, mungkin sudah dimulai petugas lain. Yang tampil sekarang keadaan terbarunya."));
}

// Stage forward, Jeda, Lanjut (times only; the timer end never changes anything).
export async function timerAction(p: RoomFormState, f: FormData): Promise<RoomFormState> {
  const execution = str(f, "execution");
  const choice = str(f, "next");
  if (!UUID.test(execution)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (choice === "pause") return run(p, f, "Tindakan dijeda.", (db, key) => pauseTreatment(db, key, execution)).then(moved);
  if (choice === "resume") return run(p, f, "Tindakan dilanjutkan.", (db, key) => resumeTreatment(db, key, execution)).then(moved);
  const stage = choice.replace(/^stage:/, "") as Stage;
  if (!choice.startsWith("stage:") || !STAGES.includes(stage)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, "Tahap berpindah.", (db, key) => advanceStage(db, key, execution, stage)).then(moved);
}
// The buttons only offer what the page shows, so a refused stage or pause means a colleague pressed first: the page is drawn again and says so.
function moved(s: RoomFormState, on = [COPY.ERR_INVALID_INPUT, COPY.ERR_VERSION_CONFLICT], said = "Petugas lain sudah mengubah tahap ini. Yang tampil sekarang keadaan terbarunya."): RoomFormState {
  if (!s.error || !on.includes(s.error)) return s;
  revalidatePath("/ruang", "layout");
  return { ...s, error: said };
}

// Selesai Tindakan: one of four outcomes, a reason for a stop, material deviations only (fields m:<request>:<item>, or one per batch m:<request>:<item>:<batch>). A note goes with it in the same
// transaction (GAPS N04): signed when the person who gave the care adds the code, else kept unsigned. The finish never waits for a signature.
export async function finishAction(p: RoomFormState, f: FormData): Promise<RoomFormState> {
  const execution = str(f, "execution");
  const outcome = str(f, "outcome") as Outcome;
  const reason = str(f, "reason");
  if (!UUID.test(execution)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!Object.hasOwn(OUTCOME_LABEL, outcome)) return stay(p, { error: "Pilih hasil tindakan." });
  if (outcome !== "completed" && reason.length < 3) return stay(p, { error: "Tulis alasan penghentian (minimal 3 huruf)." });
  const [note, code] = [str(f, "note"), str(f, "totp_code")];
  if (note && (note.length < 3 || note.length > 4000)) return stay(p, { error: NOTE_REASONS.body });
  if (code && !note) return stay(p, { error: "Tulis catatan tindakan yang akan ditandatangani, atau kosongkan kodenya." });
  const d = noteDetails(str(f, "category"), str(f, "details"));
  if ("error" in d) return stay(p, { error: d.error });
  if (Object.keys(d.details).length > 0 && !note) return stay(p, { error: "Tulis juga catatan tindakannya. Isian disimpan bersama catatan." });
  const materials: Record<string, MaterialLine[]> = {};
  for (const [k, v] of f.entries()) {
    const m = /^m:([0-9a-f-]{36}):([0-9a-f-]{36})(?::([0-9a-f-]{36}))?$/i.exec(k);
    if (!m || typeof v !== "string") continue;
    // An empty field of one batch is not "as issued": the other batch's row would then say that this one was not used at all.
    if (v.trim() === "" && m[3]) return stay(p, { error: "Isi jumlah terpakai untuk setiap batch. Tulis 0 untuk batch yang tidak dipakai." });
    if (v.trim() === "") continue;
    const q = qtyField(v); // round 4: one quantity rule ("." thousands, "," decimal)
    if (!QTY.test(q)) return stay(p, { error: `Jumlah bahan belum benar. ${QTY_HINT}` });
    (materials[m[1]] ??= []).push({ itemId: m[2], quantity: q, batchId: m[3] ?? null });
  }
  let proof: StepUp | null = null;
  return run(p, f, `Tindakan dicatat: ${OUTCOME_LABEL[outcome].toLowerCase()}.${code ? " Catatan ditandatangani." : " Catatan masih menunggu tanda tangan pelaksana."}`, async (db, key) => {
    await finishTreatment(db, key, execution, { outcome, reason: outcome === "completed" ? null : reason, ...(Object.keys(materials).length ? { materials } : {}) });
    if (note) await (proof ? signNote(db, key, execution, note, proof, undefined, undefined, Number(str(f, "points")) || undefined, d.details) : keepNote(db, key, execution, note, undefined, d.details));
  }, async () => {
    proof = code ? await roomProof(code, false) : null;
    return code && !proof ? "Kode autentikator salah. Tulis kode yang baru, atau kosongkan dan tandatangani catatan nanti." : null;
  });
}

// Bahan Tambahan: a new material request of the visit for this item into a ruang depot (the pharmacist issues it).
export async function extraMaterialAction(p: RoomFormState, f: FormData): Promise<RoomFormState> {
  const visit = str(f, "visit");
  const item = str(f, "item");
  const depot = str(f, "depot");
  const stock = str(f, "stock");
  const qty = qtyField(str(f, "qty"));
  if (!UUID.test(visit) || !UUID.test(item)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(depot) || !UUID.test(stock)) return stay(p, { error: "Pilih depot ruang dan bahan." });
  if (!QTY.test(qty) || Number(qty) <= 0) return stay(p, { error: `Jumlah harus lebih dari 0. ${QTY_HINT}` });
  if (str(f, "how") === "room") // GF-2: ordinary goods that already lie in the room
    return run(p, f, "Tercatat dipakai dari stok ruang.", (db, key) => useFromRoom(db, key, { visitId: visit, planItemId: item, depotId: depot, itemId: stock, quantity: qty }));
  return run(p, f, "Permintaan bahan tambahan dikirim ke apoteker.", (db, key) =>
    requestMaterials(db, key, { visitId: visit, roomDepotId: depot, planItemId: item, lines: [{ itemId: stock, quantity: qty }] }));
}

// Batalkan Permintaan Bahan (HYG-AUDIT-22): an open request not yet issued is cancelled (material_request_cancel: the
// room roles and the pharmacist at the branch); nothing moved, so nothing is reversed. The finish then no longer waits.
export async function cancelMaterialAction(p: RoomFormState, f: FormData): Promise<RoomFormState> {
  const request = str(f, "request");
  if (!UUID.test(request)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  return run(p, f, "Permintaan bahan dibatalkan.", (db, key) => cancelRequest(db, key, request));
}

// STOCK-07: the doctor's reason to use a one-patient vial for a second patient; without it Simpan Hasil is refused.
export async function vialReasonAction(p: RoomFormState, f: FormData): Promise<RoomFormState> {
  const request = str(f, "request");
  const vial = str(f, "vial");
  const reason = str(f, "reason");
  if (!UUID.test(request) || !UUID.test(vial)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: "Tulis alasan medisnya, 3 sampai 500 huruf." });
  return run(p, f, "Alasan disimpan. Vial ini boleh dipakai.", (db, key) => giveVialReason(db, key, request, vial, reason));
}
