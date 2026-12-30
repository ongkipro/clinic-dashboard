"use server";
// Pemeriksaan actions (UX-8, PR-10, CLIN-004, CLIN-012; T-052): Mulai Pemeriksaan, Simpan (SOAP, template,
// vitals, ICD-10), Benar / Koreksi of a BC fact, a face-map point and its removal, a plan, a plan item and its
// removal, closing a plan; Tanda Tangani with the TOTP step-up and Koreksi of a signed record (D-01, D-03); Resep (D-06). Each refuses a form rendered in another context first (HYG-009 B2-1), carries the
// form's idempotency key (rotated after every answer: n), and lets the database decide authority and validity.
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "../../../auth/instance";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import {
  addPlanItem, closePlan, createPlan, openExam, removeMark, removePlanItem, confirmFacts, saveAnswers, saveExam, setMark, verifyFact, type DoseUnit, type MapLayer, type MapTemplate,
} from "../../../modules/clinical/exam/exam";
import { setPlanDetails } from "../../../modules/clinical/plans/plans";
import { NO_ALLERGY } from "../../../modules/clinical/intake/intake";
import { verifyStepUp } from "../../../auth/server";
import { addRecordAddendum, correctRecord, RecordError, signRecord, type StepUp } from "../../../modules/clinical/records/records";
import { known, nAfter } from "../kasir/retry";
import { SESSION_LOCKED, STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { makeCopy } from "../../../modules/pharmacy/copy";
import { addPrescriptionItem, confirmSelection, createPrescription, removePrescriptionItem, type SelectionItem, setPrescriptionItemUse, setPrescriptionWeight, signPrescription } from "../../../modules/pharmacy/pharmacy";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { DOSE_HINT, doseOf, DRAFT_STOPPED, ICD10_MAX, icdRankOrder, outOfRange, parseC10, parseIcd10List, SECTION_LABEL, SHOWN_VERSION, STALE_VERSION, templateFields, TEMPLATE_FIELDS, VITALS } from "./labels";
import { ANSWERS_COPY, readAnswers } from "./safety-answers";
import { qtyField } from "../../../modules/import/sheet";

// values (GAP-07 round 5): on a refusal of the plan-item and map-mark forms the typed fields come back, so the remounted form keeps them.
export type ExamState = { error?: string; ok?: string; n?: number; shown?: string; values?: Record<string, string> };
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
    values[k] = (k === "icd" || k === "template_key") && values[k] ? `${values[k]},${v}` : v; // the repeated checkboxes: ICD-10 codes and templates
  }
  return { ...r, values };
};

const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya dokter cabang ini yang memeriksa, dan hanya dokter pemeriksanya yang mengubah.",
  ERR_NOT_FOUND: "Data tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Pemeriksaan, rencana atau kunjungan ini sudah tidak bisa diubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const next = (p: ExamState, s: ExamState): ExamState => ({ ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-120: on a locked session the sheet's actions answer in place, since going to /terkunci would drop the text typed in any of its
// forms; every other redirect still leaves the page. Nothing reached the database, so n (the key) stays: an earlier attempt may have used it.
const locked = (to: "/masuk" | "/aktifkan-2fa" | "/terkunci"): string => (to === "/terkunci" ? SESSION_LOCKED : redirect(to));
const lockedState = (p: ExamState, to: Parameters<typeof locked>[0]): ExamState => stay(p, { error: locked(to) });
// Outside review of 24 Dec 2026: every refusal before the database and an unknown outcome keep n (the rule of kasir/retry.ts), else the
// next press wrote a second plan, item or point under a fresh key. A malformed key rotates: only a remount draws a valid one.
const stay = (p: ExamState, s: ExamState): ExamState => ({ ...s, n: p.n ?? 0 });
const refused = (p: ExamState, r: { error?: string; keep?: boolean }): ExamState => (r.keep ? stay : next)(p, { error: r.error });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError && (e as { reason?: string }).reason === "stale_version") return STALE_VERSION;
  if (e instanceof CommandError) return COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("pemeriksaan", e);
};

async function inContext<T>(f: FormData, fn: (db: Db, key: string) => Promise<T>, fail = message): Promise<{ value?: T; error?: string; keep?: boolean }> {
  const key = str(f, "key");
  if (!UUID.test(key)) return { error: COPY.ERR_INVALID_INPUT };
  const rc = await requestContext();
  if (rc.kind === "redirect") return { error: locked(rc.to), keep: true };
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, keep: true };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, keep: true };
  try {
    return { value: await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key)) };
  } catch (e) {
    return { error: fail(e), keep: !known(e) };
  }
}
// Every sheet action names the visit (to revalidate) and the examination.
function ids(f: FormData) {
  const visit = str(f, "visit");
  const exam = str(f, "exam");
  return UUID.test(visit) && UUID.test(exam) ? { visit, exam } : null;
}
async function run(p: ExamState, f: FormData, ok: string, fn: (db: Db, key: string, exam: string) => Promise<unknown>, reasons: Record<string, string> = {}): Promise<ExamState> {
  const x = ids(f);
  if (!x) return stay(p, { error: COPY.ERR_NOT_FOUND });
  const r = await inContext(f, (db, key) => fn(db, key, x.exam), (e) => (e instanceof CommandError ? reasons[(e as { reason?: string }).reason ?? ""] : undefined) ?? message(e));
  if (r.error) return refused(p, r);
  revalidatePath(`/pemeriksaan/${x.visit}`);
  return next(p, { ok });
}

export async function openAction(p: ExamState, f: FormData): Promise<ExamState> {
  const visit = str(f, "visit");
  if (!UUID.test(visit)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  const r = await inContext(f, (db, key) => openExam(db, key, visit));
  if (r.error === SESSION_LOCKED) redirect("/terkunci"); // the list: nothing typed to keep
  if (r.error) return refused(p, r);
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
  const templates = f.getAll("template_key").filter((t): t is string => typeof t === "string" && t in TEMPLATE_FIELDS);
  payload.template_key = templates[0] ?? null; // the first ticked one names the sheet; the others live in their fields (0612)
  const values: Record<string, string> = {};
  for (const field of templateFields(templates)) {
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
      if (c10 === null) return { error: "Suhu diisi dalam °C dengan satu desimal. Contoh: 36,5." };
      vitals[v.key] = c10;
    } else if (!/^\d{1,4}$/.test(raw)) return { error: "Tanda vital diisi angka bulat." };
    else vitals[v.key] = Number(raw);
    const wrong = outOfRange(v.key, vitals[v.key]);
    if (wrong) return { error: wrong };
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
  if ("error" in x) return stay(p, { error: x.error });
  // One Simpan: the examination and what is new of the safety answers, both or neither (AU-clinical-6).
  const s = readAnswers(f);
  if ("error" in s) return stay(p, { error: s.error });
  const raw = str(f, "seen");
  const seen = SHOWN_VERSION.test(raw) ? raw : null;
  let shown: string | undefined;
  const out = await run(p, f, "Pemeriksaan tersimpan.", async (db, key, exam) => {
    ({ shown } = await saveExam(db, key, exam, x.payload, seen));
    if (Object.keys(s.answers).length > 0) await saveAnswers(db, key, exam, s.answers, s.shown);
  }, { ...ANSWERS_COPY, ...DRAFT_STOPPED });
  return out.ok && shown ? { ...out, shown } : out;
}

// ── Tanda Tangani (D-01, PR-13, DEC-138: TOTP step-up only) ──────────────────────────────────────────
// The proof comes from the auth factory only: a current 6-digit code (`totp_code`), or none when this session passed
// a TOTP step-up within the last 5 minutes. The database then requires the enrolled factor and the author acting as
// Dokter. Signing marks the doctor step done, which the room's start gate (examination_unsigned) waits for.
const SIGN_COPY: Record<string, string> = {
  step_up_required: "Masukkan kode autentikator 6 digit yang masih berlaku.",
  second_factor_required: "Pasang autentikator di Profil & Keamanan sebelum menandatangani.",
  "only the doctor who examined signs": "Hanya dokter pemeriksa yang menandatangani pemeriksaan ini.",
  "only the doctor who signed corrects": "Hanya dokter penanda tangan yang mengoreksi rekam medis ini.",
  correction_pending: "Masih ada koreksi lama yang menunggu keputusan petugas rekam medis.",
  signed_late: "Pemeriksaan ini ditandatangani setelah hari kunjungan, jadi tidak ada masa koreksi. Tambahkan adendum.",
  examination_unfinished: "Pemeriksaan ini sudah ditutup sebagai tidak diselesaikan.",
  correction_window_closed: "Lewat 2×24 jam sejak ditandatangani, isi klinis tidak dapat diubah (Permenkes 24/2022 Pasal 30). Tambahkan adendum.",
  body: "Tulis isi adendum, 3 sampai 2.000 huruf.",
  no_change: "Isi koreksi sama dengan versi sekarang.",
  not_signed: "Pemeriksaan belum ditandatangani.",
  stale_version: STALE_VERSION,
  reason: "Tulis alasannya, 3 sampai 500 huruf.",
};
const signMessage = (e: unknown) => (e instanceof CommandError ? SIGN_COPY[(e as { reason?: string }).reason ?? ""] : undefined) ?? message(e);
async function stepUpProof(f: FormData): Promise<StepUp | null> {
  const code = str(f, "totp_code");
  if (code && !/^\d{6}$/.test(code)) return null;
  const h = await headers();
  const auth = await getAuth();
  return code ? auth.stepUp(h, code) : auth.freshStepUp(h, 5 * 60_000); // signing narrows the window to 5 minutes (review F4)
}
// HYG-AUDIT-90: `shown` is the stored version the page showed; the signing transaction refuses a draft saved since (another tab). 0338: `parts` says the same
// of the marks, the verified facts and the safety answers.
export async function signAction(p: ExamState, f: FormData): Promise<ExamState> {
  const x = ids(f);
  const key = str(f, "key");
  const shown = str(f, "shown");
  if (!x) return stay(p, { error: COPY.ERR_NOT_FOUND });
  const parts = str(f, "parts");
  if (!SHOWN_VERSION.test(shown) || !/^[0-9a-f]{64}$/.test(parts)) return stay(p, { error: STALE_VERSION });
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") return lockedState(p, rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  const proof = await stepUpProof(f);
  if (!proof) return stay(p, { error: SIGN_COPY.step_up_required });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => signRecord(db, key, x.exam, proof, shown, parts));
  } catch (e) {
    return { error: signMessage(e), n: nAfter(p, e) };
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
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: SIGN_COPY.reason });
  const body = examPayload(f);
  if ("error" in body) return stay(p, { error: body.error });
  const x = ids(f);
  if (!x) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(str(f, "key"))) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") return lockedState(p, rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  const proof = await stepUpProof(f);
  if (!proof) return stay(p, { error: SIGN_COPY.step_up_required });
  const r = await inContext(f, async (db, key) => {
    if (!(await verifyStepUp(db, proof))) throw new RecordError("ERR_FORBIDDEN", "step_up_required");
    if (!/^\d{1,6}$/.test(str(f, "seen"))) throw new RecordError("ERR_VERSION_CONFLICT", "stale_version");
    return correctRecord(db, key, x.exam, body.payload, reason, Number(str(f, "seen")));
  }, signMessage);
  if (r.error) return refused(p, r);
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
  if (body.length < 3 || body.length > 2000) return stay(p, { error: SIGN_COPY.body });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: SIGN_COPY.reason });
  const x = ids(f);
  const key = str(f, "key");
  if (!x) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") return lockedState(p, rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  const proof = await stepUpProof(f);
  if (!proof) return stay(p, { error: SIGN_COPY.step_up_required });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => addRecordAddendum(db, key, x.exam, body, reason, proof));
  } catch (e) {
    return { error: signMessage(e), n: nAfter(p, e) };
  }
  revalidatePath(`/pemeriksaan/${x.visit}`);
  return next(p, { ok: "Adendum tersimpan dan ditandatangani; isi rekam medis tidak berubah." });
}

export async function verifyAction(p: ExamState, f: FormData): Promise<ExamState> {
  return keepTyped(await verify(p, f), f, ["value"]);
}
// Rule 109: a standing allergy is cleared one at a time with its reason, in the red box (_alergi/forms.tsx); this path refuses it.
const VERIFY_COPY: Record<string, string> = { reason: "Alergi yang masih tercatat dihapus lewat tombol Hapus di kotak alergi, dengan alasannya." };
async function verify(p: ExamState, f: FormData): Promise<ExamState> {
  const fact = str(f, "fact");
  if (!UUID.test(fact)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  // Rule 108 (0206): `shown` is the version of the value the sheet showed; intake_verify refuses a decision another doctor made since.
  // A post without one is refused too, or it would decide on a value nobody on this screen has seen.
  const shown = str(f, "shown");
  if (!SHOWN_VERSION.test(shown)) return stay(p, { error: STALE_VERSION });
  // "Tidak ada alergi" on an allergy fact: a correction to the structured no-allergy value (clears the caution).
  if (str(f, "clear") === "1") return run(p, f, "Ditandai tidak ada alergi.", (db, key, exam) => verifyFact(db, key, exam, fact, "corrected", NO_ALLERGY, shown), VERIFY_COPY);
  const decision = str(f, "decision");
  if (decision !== "confirmed" && decision !== "corrected") return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const value = decision === "corrected" ? str(f, "value") : null;
  if (decision === "corrected" && !value) return stay(p, { error: "Tulis koreksinya." });
  return run(p, f, decision === "corrected" ? "Koreksi tersimpan." : str(f, "undo") === "1" ? "Alergi dikembalikan." : "Ditandai benar.", (db, key, exam) => verifyFact(db, key, exam, fact, decision, value, shown), VERIFY_COPY);
}

// "Semua Benar" (AU-clinical-8): every fact of the list on the value its row showed; one that changed since refuses them all.
export async function verifyAllAction(p: ExamState, f: FormData): Promise<ExamState> {
  const facts = f.getAll("fact").map(String);
  const shown = f.getAll("shown").map(String);
  if (facts.length === 0 || facts.length > 100 || facts.length !== shown.length || new Set(facts).size !== facts.length || !facts.every((x) => UUID.test(x))) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (!shown.every((x) => SHOWN_VERSION.test(x))) return stay(p, { error: STALE_VERSION });
  return run(p, f, "Semua ditandai benar.", (db, key, exam) => confirmFacts(db, key, exam, facts.map((fact, i) => ({ fact, shown: shown[i] }))), VERIFY_COPY);
}

export async function markAction(p: ExamState, f: FormData): Promise<ExamState> {
  return keepTyped(await mark(p, f), f, ["x", "y", "layer", "label", "version", "dose", "dose_unit"]);
}
async function mark(p: ExamState, f: FormData): Promise<ExamState> {
  const x = Number(str(f, "x"));
  const y = Number(str(f, "y"));
  if (!/^\d{1,4}$/.test(str(f, "x")) || !/^\d{1,4}$/.test(str(f, "y")) || x > 1000 || y > 1000) return stay(p, { error: "Pilih titik pada peta." });
  const layer = str(f, "layer") as MapLayer;
  const mark: Parameters<typeof setMark>[3] = { template: str(f, "template") as MapTemplate, layer, x, y, label: str(f, "label") };
  if (!mark.label) return stay(p, { error: "Tulis keterangan titik." });
  if (layer === "tindakan") {
    const dose = doseOf(str(f, "dose"));
    if (dose === null) return stay(p, { error: `Dosis titik tindakan diisi angka: ${DOSE_HINT}.` });
    mark.dose_micro = dose;
    mark.dose_unit = str(f, "dose_unit") as DoseUnit;
    const version = str(f, "version");
    if (UUID.test(version)) mark.catalog_version_id = version;
  }
  return run(p, f, "Titik tersimpan.", (db, key, exam) => setMark(db, key, exam, mark));
}

export async function removeMarkAction(p: ExamState, f: FormData): Promise<ExamState> {
  const mark = str(f, "mark");
  if (!UUID.test(mark)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  return run(p, f, "Titik dihapus.", (db, key, exam) => removeMark(db, key, exam, mark));
}

export async function planAction(p: ExamState, f: FormData): Promise<ExamState> {
  return keepTyped(await plan(p, f), f, ["title", "condition"]);
}
async function plan(p: ExamState, f: FormData): Promise<ExamState> {
  const title = str(f, "title");
  const condition = str(f, "condition");
  if (title.length < 3 || condition.length < 3) return stay(p, { error: "Isi nama rencana dan kondisi (minimal 3 huruf)." });
  return run(p, f, "Rencana dibuat.", (db, key, exam) => createPlan(db, key, exam, title, condition));
}

export async function itemAction(p: ExamState, f: FormData): Promise<ExamState> {
  return keepTyped(await planItem(p, f), f, ["plan", "version", "stage", "qty", "dose", "dose_unit", "note"]);
}
async function planItem(p: ExamState, f: FormData): Promise<ExamState> {
  const plan = str(f, "plan");
  const version = str(f, "version");
  if (!UUID.test(plan) || !UUID.test(version)) return stay(p, { error: "Pilih item katalog." });
  if (!/^\d{1,2}$/.test(str(f, "stage")) || !/^\d{1,4}$/.test(str(f, "qty"))) return stay(p, { error: "Tahap dan jumlah diisi angka bulat." });
  const item: Parameters<typeof addPlanItem>[4] = { stage: Number(str(f, "stage")), catalog_version_id: version, qty: Number(str(f, "qty")) };
  if (item.stage < 1 || item.stage > 20 || item.qty < 1 || item.qty > 1000) return stay(p, { error: "Tahap diisi 1 sampai 20, jumlah diisi 1 sampai 1000." });
  const doseText = str(f, "dose");
  if (doseText) {
    const dose = doseOf(doseText);
    if (dose === null) return stay(p, { error: `Dosis diisi angka: ${DOSE_HINT}.` });
    if (!str(f, "dose_unit")) return stay(p, { error: "Pilih satuan dosis." });
    item.dose_micro = dose;
    item.dose_unit = str(f, "dose_unit") as DoseUnit;
  }
  const note = str(f, "note");
  if (note) item.note = note;
  return run(p, f, "Item ditambahkan.", (db, key, exam) => addPlanItem(db, key, exam, plan, item), {
    service_not_here: "Layanan ini belum tersedia di cabang ini. Pilih layanan lain, atau minta Admin Pusat menambahkannya di Data Cabang, bagian Layanan Tersedia.",
    item_stopped: "Produk ini sudah dihentikan di Stok. Pilih produk lain.",
    package_not_sold_now: "Paket ini sudah tidak dijual. Pilih paket lain atau layanannya.",
  });
}

// Hasil yang masuk akal and the week each stage begins (CF-4): a new version each time; an empty week leaves the stage without a day.
export async function planDetailsAction(p: ExamState, f: FormData): Promise<ExamState> {
  const plan = str(f, "plan");
  const expected = str(f, "expected_result");
  const keep = (s: ExamState) => keepTyped(s, f, [...f.keys()].filter((k) => k === "expected_result" || k.startsWith("week_") || k.startsWith("days_")));
  if (!UUID.test(plan)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (expected && expected.length < 3) return keep(stay(p, { error: "Hasil yang masuk akal minimal 3 huruf." }));
  const weeks: Record<string, number> = {};
  for (const k of [...f.keys()].filter((x) => /^week_\d{1,2}$/.test(x))) {
    const v = str(f, k);
    if (!v) continue;
    if (!/^\d{1,3}$/.test(v) || Number(v) > 156) return keep(stay(p, { error: "Minggu mulai diisi 0 sampai 156." }));
    weeks[k.slice(5)] = Number(v);
  }
  const days: Record<string, number> = {};
  for (const k of [...f.keys()].filter((x) => x.startsWith("days_") && UUID.test(x.slice(5)))) {
    const v = str(f, k);
    if (!v) continue;
    if (!/^\d{1,3}$/.test(v) || Number(v) < 1 || Number(v) > 365) return keep(stay(p, { error: "Jarak antar sesi diisi 1 sampai 365 hari." }));
    days[k.slice(5)] = Number(v);
  }
  return keep(await run(p, f, "Tersimpan.", (db, key, exam) => setPlanDetails(db, key, exam, plan, { ...(expected && { expected_result: expected }), stage_weeks: weeks, session_days: days }),
    { session_days: "Item rencana sudah berubah. Muat ulang halaman, lalu isi jaraknya lagi.", stage_order: "Tahap yang lebih akhir tidak boleh mulai lebih awal dari tahap sebelumnya." }));
}

export async function removeItemAction(p: ExamState, f: FormData): Promise<ExamState> {
  const item = str(f, "item");
  if (!UUID.test(item)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  return run(p, f, "Item dihapus dari rencana.", (db, key, exam) => removePlanItem(db, key, exam, item));
}

export async function closePlanAction(p: ExamState, f: FormData): Promise<ExamState> {
  const plan = str(f, "plan");
  const state = str(f, "state");
  if (!UUID.test(plan) || (state !== "completed" && state !== "stopped")) return stay(p, { error: COPY.ERR_INVALID_INPUT });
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
  product_without_stock_item: "Produk ini belum terdaftar atau sudah dihentikan di Stok. Pilih produk lain, atau minta Apoteker mengaturnya di Master Item.",
  "product not found": "Pilih produk aktif dari katalog.",
  paid_waiting: "Masih ada obat di resep ini yang sudah ditagih. Kasir mengembalikan uangnya dulu, atau apoteker menyerahkannya.",
  weight: "Berat badan diisi 0,5 sampai 400 kg, paling banyak satu angka di belakang koma.",
  "prescription validity setting": "Masa berlaku resep belum diatur. Apoteker mengusulkannya di Pengaturan, lalu Penanggung Jawab Klinik menyetujuinya.",
  quantity: "Jumlah diisi angka lebih dari 0: titik pemisah ribuan, koma desimal, contoh: 10, 1.000, atau 0,5.",
  item: "Periksa kembali isian obat.",
  // 0557
  use_required: "Pilih dulu: obat ini dioles atau diminum? Jawabannya tertulis di etiket.",
  use_cosmetic: "Produk ini kosmetik, jadi selalu obat luar.",
  "item not found": "Obat ini sudah tidak ada di draf. Muat ulang halaman.",
  // P17 (0253)
  repeats_need_days: "Isi obat ini cukup untuk berapa hari supaya resep boleh ditebus ulang.",
  repeats_too_long: "Semua ulangan harus mulai dalam 90 hari. Kurangi jumlah ulangan atau lama pakainya.",
  repeats_whole_units: "Obat yang boleh ditebus ulang harus berjumlah bulat.",
};
const RETRY = "Perubahan belum pasti tersimpan. Kirim lagi tanpa mengubah isian, atau muat ulang halaman untuk melihat keadaannya.";
const rxMessage = (e: unknown) => (e instanceof CommandError ? RX_COPY[(e as { reason?: string }).reason ?? ""] : undefined) ?? signMessage(e);
async function rxRun(p: RxState, f: FormData, ok: string, fn: (db: Db, key: string, proof: StepUp | null) => Promise<unknown>, signing = false): Promise<RxState> {
  const visit = str(f, "visit");
  const key = str(f, "key");
  if (!UUID.test(visit)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") return { ...lockedState(p, rc.to), retry: true }; // retry: the caller returns the typed fields
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  const proof = signing ? await stepUpProof(f) : null;
  if (signing && !proof) return stay(p, { error: SIGN_COPY.step_up_required });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key, proof));
  } catch (e) {
    const error = rxMessage(e);
    // Unknown outcome: same n (the form keeps its key), so a retry is the same request.
    if (!(e instanceof CommandError) && !(e instanceof GoLiveBlockedError)) return { error: RETRY, n: p.n ?? 0, retry: true };
    return { error, n: nAfter(p, e) };
  }
  revalidatePath(`/pemeriksaan/${visit}`);
  return next(p, { ok });
}
const USE: Record<string, boolean | undefined> = { luar: true, minum: false };
const rxId = (f: FormData, k: string) => (UUID.test(str(f, k)) ? str(f, k) : null);

export async function createRxAction(p: RxState, f: FormData): Promise<RxState> {
  const isAcute = str(f, "acute") === "1";
  return keepTyped(await rxRun(p, f, "Draf resep dibuat.", (db, key) => createPrescription(db, key, str(f, "visit"), { isAcute })), f, ["acute"]);
}

// One line: a product version, the quantity (a comma decimal is accepted), dose and frequency (joined as the signa the
// pharmacist reads and the label prints) and whether it is applied or swallowed (0557: no
// answer is refused by the database, but for a cosmetic).
export async function addRxItemAction(p: RxState, f: FormData): Promise<RxState> {
  const rx = rxId(f, "rx");
  const typed = Object.fromEntries(["version", "qty", "dose", "freq", "days", "repeats", "use"].map((k) => [k, str(f, k)]));
  if (!rx) return stay(p, { error: COPY.ERR_NOT_FOUND, values: typed });
  const version = rxId(f, "version");
  if (!version) return stay(p, { error: "Pilih obat dari katalog.", values: typed });
  const quantity = qtyField(str(f, "qty")); // round 4: one quantity rule ("." thousands, "," decimal)
  if (!/^\d{1,6}(\.\d{1,4})?$/.test(quantity) || Number(quantity) <= 0) return stay(p, { error: RX_COPY.quantity, values: typed });
  const dose = str(f, "dose");
  const freq = str(f, "freq");
  if (!dose || !freq || dose.length > 90 || freq.length > 100) return stay(p, { error: "Isi dosis dan frekuensi pemakaian.", values: typed });
  const signa = `${dose}, ${freq}`;
  const days = str(f, "days");
  const repeats = str(f, "repeats");
  if (days && (!/^\d{1,3}$/.test(days) || Number(days) < 1 || Number(days) > 366)) return stay(p, { error: "Isi lama pakai 1 sampai 366 hari, atau kosongkan.", values: typed });
  if (repeats && !/^\d$/.test(repeats)) return stay(p, { error: "Isi ulangan 0 sampai 9 kali.", values: typed });
  if (Number(repeats || 0) > 0 && !days) return stay(p, { error: RX_COPY.repeats_need_days, values: typed });
  const use = USE[str(f, "use")];
  const item = { catalogVersionId: version, quantity, signa, ...(use === undefined ? {} : { externalUse: use }), ...(days ? { supplyDays: Number(days) } : {}), ...(Number(repeats || 0) > 0 ? { repeats: Number(repeats) } : {}) };
  const r = await rxRun(p, f, "Obat ditambahkan ke resep.", (db, key) => addPrescriptionItem(db, key, rx, item));
  return r.error ? { ...r, values: typed } : r;
}

// "Dioles atau diminum?" on a line that was copied into the draft (0557).
export async function rxUseAction(p: RxState, f: FormData): Promise<RxState> {
  const rx = rxId(f, "rx");
  const item = rxId(f, "item");
  const use = USE[str(f, "use")];
  if (!rx || !item) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (use === undefined) return stay(p, { error: RX_COPY.use_required });
  return rxRun(p, f, use ? "Dicatat: dioles." : "Dicatat: diminum.", (db, key) => setPrescriptionItemUse(db, key, rx, item, use));
}

// P17 (0330): the weight the pharmacist checks the dose with. Never needed to sign.
export async function rxWeightAction(p: RxState, f: FormData): Promise<RxState> {
  const rx = rxId(f, "rx");
  if (!rx) return stay(p, { error: COPY.ERR_NOT_FOUND });
  const weight = str(f, "weight").replace(/\s*kg$/i, "").replace(",", ".");
  if (weight && !/^\d{1,3}(\.\d)?$/.test(weight)) return stay(p, { error: RX_COPY.weight, values: { weight: str(f, "weight") } });
  return keepTyped(await rxRun(p, f, weight ? "Berat badan dicatat di resep." : "Berat badan dihapus dari resep.", (db, key) => setPrescriptionWeight(db, key, rx, weight || null)), f, ["weight"]);
}

// P18 (0328, 0330): the patient buys it at an apotek; what was not handed over closes here.
export async function rxElsewhereAction(p: RxState, f: FormData): Promise<RxState> {
  const dispensing = rxId(f, "dispensing");
  if (!dispensing) return stay(p, { error: COPY.ERR_NOT_FOUND });
  const r = await rxRun(p, f, "Tercatat: dibeli di apotek lain. Sisa resep ini ditutup di klinik.", (db, key) => makeCopy(db, key, dispensing, "beli_lain"));
  if (r.ok) revalidatePath("/apotek", "layout");
  return r;
}

export async function removeRxItemAction(p: RxState, f: FormData): Promise<RxState> {
  const rx = rxId(f, "rx");
  const item = rxId(f, "item");
  if (!rx || !item) return stay(p, { error: COPY.ERR_NOT_FOUND });
  return rxRun(p, f, "Obat dihapus dari resep.", (db, key) => removePrescriptionItem(db, key, rx, item));
}

export async function signRxAction(p: RxState, f: FormData): Promise<RxState> {
  const rx = rxId(f, "rx");
  if (!rx) return stay(p, { error: COPY.ERR_NOT_FOUND });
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
  product_without_stock_item: "Salah satu produk belum terdaftar atau sudah dihentikan di Stok. Hapus centangnya, atau minta Apoteker atau Admin Pusat mengaturnya di Master Item.",
  "services and products only": "Paket dibeli di Kasir, bukan lewat pilihan ini.",
  "the selection of this visit is confirmed": "Pilihan kunjungan ini sudah dikonfirmasi dan dikirim ke Kasir.",
  "the visit is closed": "Kunjungan sudah selesai.",
  item_bought: "Sebagian item ini sudah dibayar, dikerjakan atau dipilih di kunjungan lain. Muat ulang halaman. Centang Beli Lagi hanya bila pasien memang membeli lagi.",
  item_held: "Dokter menahan salah satu tindakan yang dipilih karena kontraindikasi. Muat ulang halaman, lalu kirim yang lain.",
  needs_prescription: "Salah satu obat yang dipilih diserahkan dengan resep dokter klinik. Muat ulang halaman, lalu kirim yang lain.",
  item_refused: "Pasien menolak salah satu tindakan yang dipilih. Muat ulang halaman, lalu kirim yang lain.",
  "plan item not found": "Item rencana tidak ditemukan atau rencananya sudah ditutup. Muat ulang halaman.",
  quantity: "Jumlah diisi angka lebih dari 0 (paling banyak 1.000; koma desimal, contoh: 2,5).",
  // The doctor path's database rules (0156): the examining doctor, after signing, on a visit no BC accompanies.
  "only the examining doctor confirms": "Hanya dokter pemeriksa kunjungan ini yang mengirim pilihan ke Kasir.",
  visit_closed: "Kunjungan sudah selesai.",
  choice_billed: "Tagihan pilihan ini sudah terbit. Tambahan dibuat lewat rencana dan ditagih terpisah.",
  "a plan item is selected once": "Salah satu item sudah ada di pilihan kunjungan ini. Muat ulang halaman.",
  "the examination is not signed": "Tanda tangani pemeriksaan dulu, lalu kirim ke Kasir.",
  "a BC accompanies this visit": "Kunjungan ini didampingi BC: pilihan dikonfirmasi BC di Pendampingan.",
};
export async function sendToKasirAction(p: RxState, f: FormData): Promise<RxState> {
  const visit = str(f, "visit");
  const key = str(f, "key");
  if (!UUID.test(visit)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const chosen = [...new Set(f.getAll("item").filter((x): x is string => typeof x === "string" && UUID.test(x)))];
  // Every tick and quantity on the form, given back with each refusal: the form falls back to them after React's reset.
  const values: Record<string, string> = Object.fromEntries([...chosen.map((id) => [`item_${id}`, "1"]), ...[...f.keys()].filter((k) => (k.startsWith("qty_") && UUID.test(k.slice(4))) || (k.startsWith("again_") && UUID.test(k.slice(6)))).map((k) => [k, str(f, k)])]);
  if (chosen.length === 0) return stay(p, { error: "Pilih minimal satu item yang diambil pasien.", values });
  if (chosen.length > 50) return stay(p, { error: COPY.ERR_INVALID_INPUT, values });
  const items: SelectionItem[] = [];
  for (const id of chosen) {
    const q = qtyField(str(f, `qty_${id}`));
    if (q && !/^\d{1,4}(\.\d{1,4})?$/.test(q)) return stay(p, { error: SELECTION_REASON.quantity, values });
    items.push({ planItemId: id, ...(q && { quantity: q }), ...(str(f, `again_${id}`) === "1" && { again: true }) }); // Beli Lagi: more than the rest (0455)
  }
  const rc = await requestContext();
  if (rc.kind === "redirect") return { ...lockedState(p, rc.to), retry: true, values };
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN, values });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT, values });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => confirmSelection(db, key, visit, { items, ...(str(f, "more") === "1" && { more: true as const }) }));
  } catch (e) {
    if (!(e instanceof CommandError) && !(e instanceof GoLiveBlockedError)) return { error: RETRY, n: p.n ?? 0, retry: true, values };
    const reason = e instanceof CommandError ? SELECTION_REASON[(e as { reason?: string }).reason ?? ""] : undefined;
    return { error: reason ?? message(e), n: nAfter(p, e), values };
  }
  revalidatePath(`/pemeriksaan/${visit}`);
  revalidatePath("/pemeriksaan");
  revalidatePath("/kasir");
  return next(p, { ok: "Pilihan pasien dikirim ke Kasir." });
}
