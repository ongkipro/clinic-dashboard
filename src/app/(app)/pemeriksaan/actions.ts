"use server";
// Pemeriksaan actions (UX-8, PR-10, CLIN-004, CLIN-012; T-052): Mulai Pemeriksaan, Simpan (SOAP, template,
// vitals, ICD-10), Benar / Koreksi of a BC fact, a face-map point and its removal, a plan, a plan item and its
// removal, closing a plan; Tanda Tangani with the TOTP step-up and Koreksi of a signed record (D-01, D-03); Resep (D-06). Each refuses a form rendered in another context first (HYG-009 B2-1), carries the
// form's idempotency key (rotated after every answer: n), and lets the database decide authority and validity.
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "../../../auth/instance";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import {
  addPlanItem, closePlan, createPlan, openExam, removeMark, removePlanItem, saveExam, setMark, verifyFact, type DoseUnit, type MapLayer, type MapTemplate,
} from "../../../modules/clinical/exam/exam";
import { NO_ALLERGY } from "../../../modules/clinical/intake/intake";
import { verifyStepUp } from "../../../auth/server";
import { addRecordAddendum, correctRecord, RecordError, signRecord, type StepUp } from "../../../modules/clinical/records/records";
import { nAfter } from "../kasir/retry";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { addPrescriptionItem, confirmSelection, createPrescription, removePrescriptionItem, type SelectionItem, signPrescription } from "../../../modules/pharmacy/pharmacy";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { ICD10_MAX, icdRankOrder, parseC10, parseIcd10List, SECTION_LABEL, TEMPLATE_FIELDS, VITALS } from "./labels";
import { parseQtyId, qtyField } from "../../../modules/import/sheet";

// values (GAP-07 round 5): on a refusal of the plan-item and map-mark forms the typed fields come back, so the remounted form keeps them.
export type ExamState = { error?: string; ok?: string; n?: number; values?: Record<string, string> };
const keepTyped = (r: ExamState, f: FormData, names: string[]): ExamState =>
  r.error ? { ...r, values: Object.fromEntries(names.map((k) => [k, typeof f.get(k) === "string" ? (f.get(k) as string) : ""])) } : r;
// A refused SOAP save or correction keeps everything typed (HYG-AUDIT-86 review, BTN-09): React resets the form after every answer and
// SoapForm defaults to these values, so the reset puts them back, and Tanda Tangani keeps waiting while they differ from what is stored.
const SOAP_SKIP = new Set(["key", "totp_code", "icd_saved"]);
const keepSoap = (r: ExamState, f: FormData): ExamState => {
  if (!r.error) return r;
  const values: Record<string, string> = {};
  for (const [k, v] of f) {
    if (typeof v !== "string" || SOAP_SKIP.has(k) || k.startsWith("ctx_")) continue;
    values[k] = k === "icd" && values.icd ? `${values.icd},${v}` : v; // the repeated ICD-10 checkboxes
  }
  return { ...r, values };
};
const DOSE_HINT = "titik pemisah ribuan, koma desimal (mis. 4 atau 0,5)";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya dokter cabang ini yang memeriksa, dan hanya dokter pemeriksanya yang mengubah.",
  ERR_NOT_FOUND: "Data tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Pemeriksaan, rencana atau kunjungan ini sudah tidak bisa diubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak melayani kunjungan.",
  ERR_IDEMPOTENCY_CONFLICT: "Permintaan ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
// Round 4: a dose by the app's one number rule ("." thousands, "," decimal, up to 6 decimals) as integer micro-units (no float).
function doseOf(text: string): number | null {
  const q = parseQtyId(text, 6, 1000);
  if (q === null) return null;
  const [i, d = ""] = q.split(".");
  const v = Number(i) * 1_000_000 + Number(d.padEnd(6, "0"));
  return v >= 1 && v <= 1_000_000_000 ? v : null;
}
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const next = (p: ExamState, s: ExamState): ExamState => ({ ...s, n: (p.n ?? 0) + 1 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) return COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  console.error("pemeriksaan: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
};

type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
async function inContext<T>(f: FormData, fn: (db: Db, key: string) => Promise<T>, fail = message): Promise<{ value?: T; error?: string }> {
  const key = str(f, "key");
  if (!UUID.test(key)) return { error: COPY.ERR_INVALID_INPUT };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  try {
    return { value: await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key)) };
  } catch (e) {
    return { error: fail(e) };
  }
}
// Every sheet action names the visit (to revalidate) and the examination.
function ids(f: FormData) {
  const visit = str(f, "visit");
  const exam = str(f, "exam");
  return UUID.test(visit) && UUID.test(exam) ? { visit, exam } : null;
}
async function run(p: ExamState, f: FormData, ok: string, fn: (db: Db, key: string, exam: string) => Promise<unknown>): Promise<ExamState> {
  const x = ids(f);
  if (!x) return next(p, { error: COPY.ERR_NOT_FOUND });
  const r = await inContext(f, (db, key) => fn(db, key, x.exam));
  if (r.error) return next(p, { error: r.error });
  revalidatePath(`/pemeriksaan/${x.visit}`);
  return next(p, { ok });
}

export async function openAction(p: ExamState, f: FormData): Promise<ExamState> {
  const visit = str(f, "visit");
  if (!UUID.test(visit)) return next(p, { error: COPY.ERR_NOT_FOUND });
  const r = await inContext(f, (db, key) => openExam(db, key, visit));
  if (r.error) return next(p, { error: r.error });
  revalidatePath("/pemeriksaan");
  redirect(`/pemeriksaan/${visit}`);
}

// The SOAP form: four sections, the template and its fields (`tv_<field>`), vitals (`vital_<key>`, whole
// numbers; temperature typed in °C with one decimal and stored in tenths), ICD-10 codes (`icd`, repeated, plus free
// codes in `icd_lain`).
// Empty values are left out; the database validates the rest (ranges included). The same fields make a correction.
function examPayload(f: FormData): { payload: Record<string, unknown> } | { error: string } {
  const payload: Record<string, unknown> = {};
  for (const k of Object.keys(SECTION_LABEL)) payload[k] = str(f, k) || null;
  const tpl = str(f, "template_key");
  payload.template_key = tpl || null;
  const values: Record<string, string> = {};
  for (const field of TEMPLATE_FIELDS[tpl] ?? []) {
    const v = str(f, `tv_${field.key}`);
    if (v) values[field.key] = v;
  }
  payload.template_values = values;
  const vitals: Record<string, number> = {};
  for (const v of VITALS) {
    const raw = str(f, `vital_${v.key}`);
    if (!raw) continue;
    if (v.key === "suhu_c10") {
      const c10 = parseC10(raw);
      if (c10 === null) return { error: "Suhu diisi dalam °C dengan satu desimal, mis. 36,5." };
      vitals[v.key] = c10;
      continue;
    }
    if (!/^\d{1,4}$/.test(raw)) return { error: "Tanda vital diisi angka bulat." };
    vitals[v.key] = Number(raw);
  }
  payload.vitals = vitals;
  const extra = parseIcd10List(str(f, "icd_lain"));
  if ("bad" in extra) return { error: `Kode ICD-10 "${extra.bad}" tidak sesuai format, contoh: L70.0 atau Z41.1.` };
  const chosen = new Set([...f.getAll("icd").filter((c): c is string => typeof c === "string" && c !== ""), ...extra.codes]);
  const codes = icdRankOrder(str(f, "icd_saved"), chosen);
  if (codes.length > ICD10_MAX) return { error: `Diagnosis paling banyak ${ICD10_MAX} kode ICD-10.` };
  payload.icd10_codes = codes;
  return { payload };
}
export async function saveAction(p: ExamState, f: FormData): Promise<ExamState> {
  return keepSoap(await saveSoap(p, f), f);
}
async function saveSoap(p: ExamState, f: FormData): Promise<ExamState> {
  const x = examPayload(f);
  if ("error" in x) return next(p, { error: x.error });
  return run(p, f, "Pemeriksaan tersimpan.", (db, key, exam) => saveExam(db, key, exam, x.payload));
}

// ── Tanda Tangani (D-01, PR-13, DEC-138: TOTP step-up only) ──────────────────────────────────────────
// The proof comes from the auth factory only: a current 6-digit code (`totp_code`), or none when this session passed
// a TOTP step-up within the last 5 minutes. The database then requires the enrolled factor and the author acting as
// Dokter. Signing marks the doctor step done, which the room's start gate (examination_unsigned) waits for.
const SIGN_COPY: Record<string, string> = {
  step_up_required: "Masukkan kode autentikator 6 digit yang masih berlaku.",
  second_factor_required: "Aktifkan autentikasi dua faktor (2FA) di Keamanan Akun sebelum menandatangani.",
  "only the doctor who examined signs": "Hanya dokter pemeriksa yang menandatangani pemeriksaan ini.",
  "only the doctor who signed corrects": "Hanya dokter penanda tangan yang mengoreksi rekam medis ini.",
  correction_pending: "Masih ada koreksi lama yang menunggu keputusan petugas rekam medis.",
  correction_window_closed: "Lewat 2×24 jam sejak ditandatangani, isi klinis tidak dapat diubah (Permenkes 24/2022 Pasal 30). Tambahkan adendum.",
  body: "Tulis isi adendum (3–2000 huruf).",
  no_change: "Isi koreksi sama dengan versi sekarang.",
  not_signed: "Pemeriksaan belum ditandatangani.",
  reason: "Tulis alasannya (3–500 huruf).",
};
const signMessage = (e: unknown) => (e instanceof CommandError ? SIGN_COPY[(e as { reason?: string }).reason ?? ""] : undefined) ?? message(e);
async function stepUpProof(f: FormData): Promise<StepUp | null> {
  const code = str(f, "totp_code");
  if (code && !/^\d{6}$/.test(code)) return null;
  const h = await headers();
  const auth = await getAuth();
  return code ? auth.stepUp(h, code) : auth.freshStepUp(h, 5 * 60_000); // signing narrows the window to 5 minutes (review F4)
}
export async function signAction(p: ExamState, f: FormData): Promise<ExamState> {
  const x = ids(f);
  const key = str(f, "key");
  if (!x) return next(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return next(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return next(p, { error: STALE_CONTEXT });
  const proof = await stepUpProof(f);
  if (!proof) return next(p, { error: SIGN_COPY.step_up_required });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => signRecord(db, key, x.exam, proof));
  } catch (e) {
    return next(p, { error: signMessage(e) });
  }
  revalidatePath(`/pemeriksaan/${x.visit}`);
  revalidatePath("/pemeriksaan");
  revalidatePath(`/ruang/${x.visit}`);
  return next(p, { ok: "Pemeriksaan ditandatangani dan terkunci." });
}

// ── Koreksi (D-03, PR-13, CLIN-023) ──────────────────────────────────────────────────────────────────
// The author corrects a signed record with the sheet's fields and a reason within 48 h of signing: a new version at once
// (the net delta). Later the database refuses (correction_window_closed, 0169, Permenkes 24/2022 Pasal 30(6)); only an
// addendum is left (addendumAction). The prior versions stay readable (Riwayat versi).
// DEC-145 (3): a correction needs the same TOTP step-up as signing (a current code, or none within 5 minutes of this
// session's last step-up), minted before the tenant transaction and verified inside it (verifyStepUp: session, account,
// deadline, live session) before record_correct runs; the module command is unchanged.
export async function correctAction(p: ExamState, f: FormData): Promise<ExamState> {
  return keepSoap(await correctSoap(p, f), f);
}
async function correctSoap(p: ExamState, f: FormData): Promise<ExamState> {
  const reason = str(f, "reason");
  if (reason.length < 3 || reason.length > 500) return next(p, { error: SIGN_COPY.reason });
  const body = examPayload(f);
  if ("error" in body) return next(p, { error: body.error });
  const x = ids(f);
  if (!x) return next(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(str(f, "key"))) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return next(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return next(p, { error: STALE_CONTEXT });
  const proof = await stepUpProof(f);
  if (!proof) return next(p, { error: SIGN_COPY.step_up_required });
  const r = await inContext(f, async (db, key) => {
    if (!(await verifyStepUp(db, proof))) throw new RecordError("ERR_FORBIDDEN", "step_up_required");
    return correctRecord(db, key, x.exam, body.payload, reason);
  }, signMessage);
  if (r.error) return next(p, { error: r.error });
  revalidatePath(`/pemeriksaan/${x.visit}`);
  return next(p, { ok: "Koreksi tersimpan sebagai versi baru; versi lama tetap dapat dibaca." });
}

// ── Adendum (HYG-AUDIT-55, 0169; Pasal 16(1)-(3), 30(4)) ─────────────────────────────────────────────
// A doctor of the examination's branch adds a signed note to a signed record: body and reason, with the same TOTP step-up as
// signing (verified inside the transaction). The record and its versions never change. A known answer rotates the form's key;
// an unknown outcome keeps it, so a resend replays instead of writing a second addendum (kasir/retry.ts).
export async function addendumAction(p: ExamState, f: FormData): Promise<ExamState> {
  const body = str(f, "body");
  const reason = str(f, "reason");
  if (body.length < 3 || body.length > 2000) return next(p, { error: SIGN_COPY.body });
  if (reason.length < 3 || reason.length > 500) return next(p, { error: SIGN_COPY.reason });
  const x = ids(f);
  const key = str(f, "key");
  if (!x) return next(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return next(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return next(p, { error: STALE_CONTEXT });
  const proof = await stepUpProof(f);
  if (!proof) return next(p, { error: SIGN_COPY.step_up_required });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => addRecordAddendum(db, key, x.exam, body, reason, proof));
  } catch (e) {
    return { error: signMessage(e), n: nAfter(p, e) };
  }
  revalidatePath(`/pemeriksaan/${x.visit}`);
  return next(p, { ok: "Adendum tersimpan dan ditandatangani; isi rekam medis tidak berubah." });
}

export async function verifyAction(p: ExamState, f: FormData): Promise<ExamState> {
  const fact = str(f, "fact");
  // "Tidak ada alergi" on an allergy fact: a correction to the structured no-allergy value (clears the caution).
  if (str(f, "clear") === "1") return run(p, f, "Ditandai tidak ada alergi.", (db, key, exam) => verifyFact(db, key, exam, fact, "corrected", NO_ALLERGY));
  const decision = str(f, "decision");
  if (!UUID.test(fact) || (decision !== "confirmed" && decision !== "corrected")) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const value = decision === "corrected" ? str(f, "value") : null;
  if (decision === "corrected" && !value) return next(p, { error: "Tulis koreksinya." });
  return run(p, f, decision === "confirmed" ? "Ditandai benar." : "Koreksi tersimpan.", (db, key, exam) => verifyFact(db, key, exam, fact, decision, value));
}

export async function markAction(p: ExamState, f: FormData): Promise<ExamState> {
  return keepTyped(await mark(p, f), f, ["x", "y", "layer", "label", "version", "dose", "dose_unit"]);
}
async function mark(p: ExamState, f: FormData): Promise<ExamState> {
  const x = Number(str(f, "x"));
  const y = Number(str(f, "y"));
  if (!/^\d{1,4}$/.test(str(f, "x")) || !/^\d{1,4}$/.test(str(f, "y")) || x > 1000 || y > 1000) return next(p, { error: "Pilih titik pada peta." });
  const layer = str(f, "layer") as MapLayer;
  const mark: Parameters<typeof setMark>[3] = { template: str(f, "template") as MapTemplate, layer, x, y, label: str(f, "label") };
  if (!mark.label) return next(p, { error: "Tulis keterangan titik." });
  if (layer === "tindakan") {
    const dose = doseOf(str(f, "dose"));
    if (dose === null) return next(p, { error: `Dosis titik tindakan diisi angka: ${DOSE_HINT}.` });
    mark.dose_micro = dose;
    mark.dose_unit = str(f, "dose_unit") as DoseUnit;
    const version = str(f, "version");
    if (UUID.test(version)) mark.catalog_version_id = version;
  }
  return run(p, f, "Titik tersimpan.", (db, key, exam) => setMark(db, key, exam, mark));
}

export async function removeMarkAction(p: ExamState, f: FormData): Promise<ExamState> {
  const mark = str(f, "mark");
  if (!UUID.test(mark)) return next(p, { error: COPY.ERR_NOT_FOUND });
  return run(p, f, "Titik dihapus.", (db, key, exam) => removeMark(db, key, exam, mark));
}

export async function planAction(p: ExamState, f: FormData): Promise<ExamState> {
  const title = str(f, "title");
  const condition = str(f, "condition");
  if (title.length < 3 || condition.length < 3) return next(p, { error: "Isi nama rencana dan kondisi (minimal 3 huruf)." });
  return run(p, f, "Rencana dibuat.", (db, key, exam) => createPlan(db, key, exam, title, condition));
}

export async function itemAction(p: ExamState, f: FormData): Promise<ExamState> {
  return keepTyped(await planItem(p, f), f, ["version", "stage", "qty", "dose", "dose_unit", "note"]);
}
async function planItem(p: ExamState, f: FormData): Promise<ExamState> {
  const plan = str(f, "plan");
  const version = str(f, "version");
  if (!UUID.test(plan) || !UUID.test(version)) return next(p, { error: "Pilih item katalog." });
  if (!/^\d{1,2}$/.test(str(f, "stage")) || !/^\d{1,4}$/.test(str(f, "qty"))) return next(p, { error: "Tahap dan jumlah diisi angka bulat." });
  const item: Parameters<typeof addPlanItem>[4] = { stage: Number(str(f, "stage")), catalog_version_id: version, qty: Number(str(f, "qty")) };
  const doseText = str(f, "dose");
  if (doseText) {
    const dose = doseOf(doseText);
    if (dose === null) return next(p, { error: `Dosis diisi angka: ${DOSE_HINT}.` });
    item.dose_micro = dose;
    item.dose_unit = str(f, "dose_unit") as DoseUnit;
  }
  const note = str(f, "note");
  if (note) item.note = note;
  return run(p, f, "Item ditambahkan.", (db, key, exam) => addPlanItem(db, key, exam, plan, item));
}

export async function removeItemAction(p: ExamState, f: FormData): Promise<ExamState> {
  const item = str(f, "item");
  if (!UUID.test(item)) return next(p, { error: COPY.ERR_NOT_FOUND });
  return run(p, f, "Item dihapus dari rencana.", (db, key, exam) => removePlanItem(db, key, exam, item));
}

export async function closePlanAction(p: ExamState, f: FormData): Promise<ExamState> {
  const plan = str(f, "plan");
  const state = str(f, "state");
  if (!UUID.test(plan) || (state !== "completed" && state !== "stopped")) return next(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, state === "completed" ? "Rencana selesai." : "Rencana dihentikan.", (db, key, exam) => closePlan(db, key, exam, plan, state));
}

// ── Resep (D-06, PR-18, 19:91; HYG-AUDIT-8) ──────────────────────────────────────────────────────────
// The doctor's prescription on the sheet over the pharmacy module: Buat Resep, an item from the catalogue (dose and
// frequency make the signa) and its removal, Tanda Tangani with the same TOTP step-up as the examination. The database
// decides authority (a doctor at the branch; only the prescriber edits or signs; a signed prescription is locked).
// Idempotency: after an unknown outcome (no answer from the database) the state keeps n, so the form keeps its key
// and a retry replays the first attempt instead of writing twice; any known answer rotates the key. Nothing clinical
// is logged (message() logs the error class only).
// `values`: on a retry, the add-item fields as submitted, so the kept key is resent with the same body (review F4).
export type RxState = ExamState & { retry?: boolean; values?: Record<string, string> };
const RX_COPY: Record<string, string> = {
  "only the prescriber edits or signs": "Hanya dokter penulis resep yang mengubah atau menandatangani resep ini.",
  "only the examining doctor prescribes": "Hanya dokter pemeriksa kunjungan ini yang dapat menulis atau menandatangani resep.",
  "the prescription is signed": "Resep sudah ditandatangani dan terkunci.",
  "the visit is closed": "Kunjungan sudah selesai; resep tidak dapat ditulis atau ditandatangani.",
  empty_prescription: "Tambahkan minimal satu obat sebelum menandatangani.",
  special_item: "Obat ini termasuk daftar obat khusus dan tidak dapat diresepkan di sini.",
  product_without_stock_item: "Produk ini belum terdaftar sebagai item stok aktif. Minta apoteker mendaftarkannya.",
  "product not found": "Pilih produk aktif dari katalog.",
  "prescription validity setting": "Masa berlaku resep (SET-48) belum diatur.",
  quantity: "Jumlah diisi angka lebih dari 0: titik pemisah ribuan, koma desimal (mis. 10, 1.000 atau 0,5).",
  item: "Periksa kembali isian obat.",
};
const RETRY = "Belum pasti tersimpan. Kirim ulang tanpa mengubah isian untuk mengulang permintaan yang sama, atau muat ulang halaman untuk melihat keadaannya.";
const rxMessage = (e: unknown) => (e instanceof CommandError ? RX_COPY[(e as { reason?: string }).reason ?? ""] : undefined) ?? signMessage(e);
async function rxRun(p: RxState, f: FormData, ok: string, fn: (db: Db, key: string, proof: StepUp | null) => Promise<unknown>, signing = false): Promise<RxState> {
  const visit = str(f, "visit");
  const key = str(f, "key");
  if (!UUID.test(visit)) return next(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return next(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return next(p, { error: STALE_CONTEXT });
  const proof = signing ? await stepUpProof(f) : null;
  if (signing && !proof) return next(p, { error: SIGN_COPY.step_up_required });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key, proof));
  } catch (e) {
    const error = rxMessage(e);
    // Unknown outcome: same n (the form keeps its key), so a retry is the same request.
    if (!(e instanceof CommandError) && !(e instanceof GoLiveBlockedError)) return { error: RETRY, n: p.n ?? 0, retry: true };
    return next(p, { error });
  }
  revalidatePath(`/pemeriksaan/${visit}`);
  return next(p, { ok });
}
const rxId = (f: FormData, k: string) => (UUID.test(str(f, k)) ? str(f, k) : null);

export async function createRxAction(p: RxState, f: FormData): Promise<RxState> {
  const isAcute = str(f, "acute") === "1";
  return rxRun(p, f, "Draf resep dibuat.", (db, key) => createPrescription(db, key, str(f, "visit"), { isAcute }));
}

// One line: a product version, the quantity (a comma decimal is accepted), dose and frequency (joined as the signa the
// pharmacist reads and the label prints), an optional KFA code and the external-use flag (etiket biru).
export async function addRxItemAction(p: RxState, f: FormData): Promise<RxState> {
  const rx = rxId(f, "rx");
  if (!rx) return next(p, { error: COPY.ERR_NOT_FOUND });
  const version = rxId(f, "version");
  if (!version) return next(p, { error: "Pilih obat dari katalog." });
  const quantity = qtyField(str(f, "qty")); // round 4: one quantity rule ("." thousands, "," decimal)
  if (!/^\d{1,6}(\.\d{1,4})?$/.test(quantity) || Number(quantity) <= 0) return next(p, { error: RX_COPY.quantity });
  const dose = str(f, "dose");
  const freq = str(f, "freq");
  if (!dose || !freq || dose.length > 90 || freq.length > 100) return next(p, { error: "Isi dosis dan frekuensi pemakaian." });
  const signa = `${dose}, ${freq}`;
  const kfa = str(f, "kfa");
  if (kfa && !/^[0-9A-Za-z.-]{3,40}$/.test(kfa)) return next(p, { error: "Kode KFA berisi 3–40 huruf, angka, titik atau tanda hubung." });
  const item = { catalogVersionId: version, quantity, signa, kfaCode: kfa || null, externalUse: str(f, "external") === "1" };
  const r = await rxRun(p, f, "Obat ditambahkan ke resep.", (db, key) => addPrescriptionItem(db, key, rx, item));
  return r.retry ? { ...r, values: { version, qty: str(f, "qty"), dose, freq, kfa, external: item.externalUse ? "1" : "" } } : r;
}

export async function removeRxItemAction(p: RxState, f: FormData): Promise<RxState> {
  const rx = rxId(f, "rx");
  const item = rxId(f, "item");
  if (!rx || !item) return next(p, { error: COPY.ERR_NOT_FOUND });
  return rxRun(p, f, "Obat dihapus dari resep.", (db, key) => removePrescriptionItem(db, key, rx, item));
}

export async function signRxAction(p: RxState, f: FormData): Promise<RxState> {
  const rx = rxId(f, "rx");
  if (!rx) return next(p, { error: COPY.ERR_NOT_FOUND });
  return rxRun(p, f, "Resep ditandatangani dan terkunci.", (db, key, proof) => signPrescription(db, key, rx, proof!), true);
}

// ── Kirim ke Kasir (HYG-AUDIT-22; 19:87, C-01, PR-18) ──────────────────────────────────────────────────
// A visit without a BC: the examining doctor confirms the items the patient takes (`item`, repeated; `qty_<item>`,
// blank = the plan's quantity) as the visit's selection through the same command as the BC's Diskusi Pilihan
// (selection_confirm, bound in the database by 0156 to the examining doctor, a signed examination and a visit without an
// intake; once per visit; an open visit only; no guiding or closing BC). The visit then
// waits in Kasir ▸ Siap ditagih. Same key rule as Resep: an unknown outcome keeps the key and the chosen rows (`values`).
const SELECTION_REASON: Record<string, string> = {
  special_item: "Item khusus disiapkan apoteker lewat resep, bukan lewat pilihan.",
  product_without_stock_item: "Produk ini belum terhubung ke stok. Minta admin melengkapi katalog.",
  "services and products only": "Paket dibeli di Kasir, bukan lewat pilihan ini.",
  "the selection of this visit is confirmed": "Pilihan kunjungan ini sudah dikonfirmasi dan dikirim ke Kasir.",
  "the visit is closed": "Kunjungan sudah selesai.",
  "plan item not found": "Item rencana tidak ditemukan atau rencananya sudah ditutup. Muat ulang halaman.",
  quantity: "Jumlah diisi angka lebih dari 0 (paling banyak 1000; koma desimal, mis. 2,5).",
  // The doctor path's database rules (0156): the examining doctor, after signing, on a visit no BC accompanies.
  "only the examining doctor confirms": "Hanya dokter pemeriksa kunjungan ini yang mengirim pilihan ke Kasir.",
  "the examination is not signed": "Tanda tangani pemeriksaan dulu, lalu kirim ke Kasir.",
  "a BC accompanies this visit": "Kunjungan ini didampingi BC: pilihan dikonfirmasi BC di Pendampingan.",
};
export async function sendToKasirAction(p: RxState, f: FormData): Promise<RxState> {
  const visit = str(f, "visit");
  const key = str(f, "key");
  if (!UUID.test(visit)) return next(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const chosen = [...new Set(f.getAll("item").filter((x): x is string => typeof x === "string" && UUID.test(x)))];
  if (chosen.length === 0) return next(p, { error: "Pilih minimal satu item yang diambil pasien." });
  if (chosen.length > 50) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const items: SelectionItem[] = [];
  const values: Record<string, string> = {};
  for (const id of chosen) {
    const q = qtyField(str(f, `qty_${id}`));
    if (q && !/^\d{1,4}(\.\d{1,4})?$/.test(q)) return next(p, { error: SELECTION_REASON.quantity });
    items.push(q ? { planItemId: id, quantity: q } : { planItemId: id });
    values[`item_${id}`] = "1";
    values[`qty_${id}`] = str(f, `qty_${id}`);
  }
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return next(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return next(p, { error: STALE_CONTEXT });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => confirmSelection(db, key, visit, { items }));
  } catch (e) {
    if (!(e instanceof CommandError) && !(e instanceof GoLiveBlockedError)) return { error: RETRY, n: p.n ?? 0, retry: true, values };
    const reason = e instanceof CommandError ? SELECTION_REASON[(e as { reason?: string }).reason ?? ""] : undefined;
    return next(p, { error: reason ?? message(e) });
  }
  revalidatePath(`/pemeriksaan/${visit}`);
  revalidatePath("/pemeriksaan");
  revalidatePath("/kasir");
  return next(p, { ok: "Pilihan dikonfirmasi dan dikirim ke Kasir (Siap ditagih)." });
}
