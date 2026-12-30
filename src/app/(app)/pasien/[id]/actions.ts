"use server";
// Profil Pasien actions (UX-29, PR-49, T-040): Catat Persetujuan, Tarik Persetujuan, Ubah Data (HYG-AUDIT-22) and Ganti BC Pembimbing
// (HYG-AUDIT-44). Each refuses a
// form rendered in another context first (HYG-009 B2-1); the database decides authority (the six
// recorders), the shown text and the rules (care notice not withdrawable). Every write carries the
// form's per-mount idempotency key.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type ConsentChannel, type GrantablePurpose, grantConsent } from "../../../../modules/patients/consents/consents";
import { NO_OCCUPATION, NOT_FILLED } from "../../../../modules/patients/empty";
import { completePatient, correctIdentity, type GuardianInput, normaliseIdentity, normalisePhone, PATIENT_EDIT_KINDS, type PatientEdit, type PatientEditKind, updatePatient, writeGuardian } from "../../../../modules/patients/patients";
import { notePlanChoice, type PlanChoice } from "../../../../modules/clinical/plans/plans";
import { shortDay } from "../../../../modules/clinical/plans/words";
import { withdrawFromProfile } from "../../../../modules/patients/profile";
import { HOST_PATH } from "../../pemeriksaan/_media/labels";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { replaceGuidingBc } from "../../../../modules/commission/commission";
import { known, nAfter } from "../../kasir/retry";

export type ConsentState = { error?: string; ok?: string; values?: Record<string, string>; n?: number };

const PURPOSES = ["care_notice", "clinical_photo", "marketing_wa", "publication"];
const CHANNELS = ["in_person", "paper", "whatsapp", "phone"];
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk mencatat persetujuan.",
  ERR_NOT_FOUND: "Pasien, teks atau persetujuan tidak ditemukan. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  consent_text_changed: "Teks persetujuan baru saja diperbarui. Muat ulang dan tunjukkan teks terbaru ke pasien.",
  already_granted: "Persetujuan ini sudah aktif.",
  under_age: "Persetujuan promo hanya untuk pasien 18 tahun ke atas.",
  not_withdrawable: "Pemberitahuan layanan & rekam medis tidak dapat ditarik.",
  already_withdrawn: "Persetujuan ini sudah ditarik.",
  reason: "Tulis alasan penarikan (minimal 3 huruf).",
  until_on: "Pilih tanggal mulai besok sampai paling lama 6 bulan.",
  plan_closed: "Rencana ini sudah ditutup. Muat ulang halaman.",
  choice_same: "Ini sudah dicatat. Muat ulang halaman.",
  choice: "Pilih jenis persetujuan dan salurannya.",
};
const done = <S extends { n?: number }>(prev: S, s: S): S => ({ ...s, n: (prev.n ?? 0) + 1 });
// A refusal before the database keeps n, so the form keeps its key: it may be the one of an unknown outcome (HYG-AUDIT-96). Only a malformed key rotates.
const stay = <S extends { n?: number }>(prev: S, s: S): S => ({ ...s, n: prev.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return COPY[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("profil-pasien", e);
};

async function write(prev: ConsentState, f: FormData, work: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0], key: string) => Promise<{ ok: boolean; code?: string }>, ok: string, values: Record<string, string>) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(prev, { error: COPY.ERR_FORBIDDEN, values });
  if (staleContext(f, rc.active.context)) return stay(prev, { error: STALE_CONTEXT, values });
  const key = str(f, "key");
  const patient = str(f, "patient");
  if (!UUID.test(key)) return done(prev, { error: COPY.ERR_VERSION_CONFLICT, values });
  if (!UUID.test(patient)) return stay(prev, { error: COPY.ERR_VERSION_CONFLICT, values });
  try {
    const r = await withTenantContext(await appPool(), rc.active.context, (db) => work(db, key));
    if (!r.ok) return done(prev, { error: COPY[r.code ?? ""] ?? COPY.ERR_FORBIDDEN, values });
  } catch (e) {
    return { error: message(e), values, n: nAfter(prev, e) };
  }
  revalidatePath(`/pasien/${patient}`);
  const path = str(f, "path"); // recorded on the photo card of a visit
  if (HOST_PATH.test(path)) revalidatePath(path);
  return done(prev, { ok });
}

export async function grantAction(prev: ConsentState, f: FormData): Promise<ConsentState> {
  const purpose = str(f, "purpose");
  const channel = str(f, "channel");
  const text = str(f, "text");
  const values = { purpose, channel };
  if (!PURPOSES.includes(purpose) || !CHANNELS.includes(channel)) return stay(prev, { error: COPY.choice, values });
  if (!UUID.test(text)) return stay(prev, { error: COPY.ERR_NOT_FOUND, values });
  return write(prev, f, (db, key) => grantConsent(db, key, {
    patientId: str(f, "patient"), purpose: purpose as GrantablePurpose, textId: text, channel: channel as ConsentChannel,
  }), "Persetujuan dicatat.", values);
}

export async function withdrawAction(prev: ConsentState, f: FormData): Promise<ConsentState> {
  const consent = str(f, "consent");
  const channel = str(f, "channel");
  const reason = str(f, "reason");
  const values = { channel, reason };
  if (!UUID.test(consent)) return stay(prev, { error: COPY.ERR_NOT_FOUND, values });
  if (!CHANNELS.includes(channel)) return stay(prev, { error: COPY.choice, values });
  if (reason.length < 3) return stay(prev, { error: COPY.reason, values });
  return write(prev, f, (db, key) => withdrawFromProfile(db, key, { patientId: str(f, "patient"), consentId: consent, channel: channel as ConsentChannel, reason }), "Persetujuan ditarik.", values);
}

// ── Ubah Data (HYG-AUDIT-22, 17:235) ────────────────────────────────────────────────────────────────
// `keep` marks an unknown outcome: the form keeps its idempotency key so a resend replays (it may have committed).
export type EditState = { error?: string; ok?: string; values?: Record<string, string>; n?: number; keep?: boolean };
const EDIT_FIELDS = ["full_name", "birth_date", "sex", "religion", "occupation", "education", "marital_status", "address", "phone"] as const;
const G_FIELDS = ["g_name", "g_relation", "g_phone", "g_document"] as const;
const EDIT_COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk mengubah data pasien. Minta front office atau manajer cabang.",
  ERR_NOT_FOUND: "Pasien tidak ditemukan. Muat ulang halaman.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_VERSION_CONFLICT: "Data pasien sudah diubah orang lain. Muat ulang halaman, lalu ulangi perubahan.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  patient_merged: "Data ini sudah digabung ke pasien lain. Ubah data di profil pasien utama.",
  patient_changed: "Data pasien sudah diubah orang lain. Muat ulang halaman, lalu ulangi perubahan.",
  no_change: "Tidak ada data yang berubah.",
  reason: "Tulis alasan perubahan (minimal 3 huruf).",
  kind: "Pilih jenis perubahan: datanya memang berubah, atau dulu salah ketik.",
  late_identity_needs_records_officer: "Nama, tanggal lahir, dan jenis kelamin yang dicatat lebih dari 2×24 jam lalu hanya diubah petugas rekam medis atau penanggung jawab klinik (Permenkes 24/2022 Pasal 30), juga bila datanya memang berubah, misalnya nama setelah menikah.",
  late_admin_fix_needs_records_officer: "Data ini dicatat lebih dari 2×24 jam lalu. Koreksi salah ketik dilakukan petugas rekam medis atau penanggung jawab klinik (Permenkes 24/2022 Pasal 30). Bila datanya memang berubah, pilih \"Data berubah\".",
  phone: "Nomor HP belum benar. Contoh: 081234567890.",
  "birth date": "Tanggal lahir belum benar.",
  guardian_required: "Pasien di bawah 18 tahun perlu wali. Isi nama wali di formulir ini.",
  guardian_name: "Isi nama wali, 2 sampai 120 huruf.",
  guardian_relation: "Pilih hubungan wali dengan pasien.",
  guardian_phone: "Nomor HP wali belum benar. Contoh: 081234567890.",
  guardian_document: "Pilih dokumen wali dari daftar.",
  guardian_exists: "Wali ini sudah tercatat. Pakai Ubah untuk membetulkan datanya.",
  guardian_changed: "Data wali sudah diubah orang lain. Muat ulang halaman, lalu ulangi.",
  required_fields: "Lengkapi nama, jenis kelamin, agama, pekerjaan, pendidikan dan status perkawinan.",
};
const editMessage = (e: unknown, mode?: "add" | "edit" | "end") => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) {
    const reason = (e as { reason?: string }).reason ?? "";
    if (mode === "end" && reason === "guardian_required") return "Pasien di bawah 18 tahun harus punya wali. Tambah wali yang baru dulu, lalu akhiri yang ini.";
    if (mode === "end" && reason === "reason") return "Tulis alasan (minimal 3 huruf).";
    return EDIT_COPY[reason] ?? EDIT_COPY[e.code] ?? EDIT_COPY.ERR_FORBIDDEN;
  }
  return unsure("profil-pasien edit", e, "Perubahan belum pasti tersimpan. Kirim ulang untuk memastikan, atau muat ulang untuk melihat keadaannya.");
};
function readGuardian(values: Record<string, string>): { ok: true; input: GuardianInput | null } | { ok: false; error: string } {
  const name = values.g_name ?? "";
  const phone = values.g_phone ?? "";
  const doc = values.g_document ?? "";
  if (!name) {
    if (phone || doc) return { ok: false, error: "Isi nama wali." };
    return { ok: true, input: null };
  }
  return { ok: true, input: { name, relation: values.g_relation ?? "", phone: phone || null, document: doc || null } };
}
// The snapshot the form showed, posted back as JSON: exactly the nine fields, each a string or null.
function parseBefore(raw: string): PatientEdit | null {
  try {
    const j = JSON.parse(raw) as Record<string, unknown>;
    if (!j || typeof j !== "object" || Array.isArray(j) || Object.keys(j).length !== EDIT_FIELDS.length) return null;
    for (const k of EDIT_FIELDS) if (!(k in j) || (j[k] !== null && typeof j[k] !== "string")) return null;
    return j as PatientEdit;
  } catch {
    return null;
  }
}

export async function guardianAction(prev: EditState, f: FormData): Promise<EditState> {
  const mode = str(f, "mode");
  const key = str(f, "key");
  const patient = str(f, "patient");
  const guardian = str(f, "guardian");
  const values: Record<string, string> = mode === "end"
    ? { reason: str(f, "reason") }
    : Object.fromEntries(G_FIELDS.map((k) => [k, str(f, k)]));
  if (!UUID.test(key) || !UUID.test(patient) || !["add", "edit", "end"].includes(mode) || (mode !== "add" && !UUID.test(guardian))) {
    return done(prev, { error: EDIT_COPY.ERR_VERSION_CONFLICT, values });
  }
  const m = mode as "add" | "edit" | "end";
  if (m === "end") {
    if (values.reason.length < 3 || values.reason.length > 300) return done(prev, { error: "Tulis alasan (minimal 3 huruf).", values, keep: true });
  } else {
    if (values.g_name.length < 2 || values.g_name.length > 120) return done(prev, { error: EDIT_COPY.guardian_name, values, keep: true });
  }
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return done(prev, { error: EDIT_COPY.ERR_FORBIDDEN, values, keep: true });
  if (staleContext(f, rc.active.context)) return done(prev, { error: STALE_CONTEXT, values, keep: true });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) =>
      writeGuardian(db, key, patient, m === "end"
        ? { id: guardian, fields: null, reason: values.reason }
        : {
          id: m === "edit" ? guardian : null,
          fields: { name: values.g_name, relation: values.g_relation, phone: values.g_phone || null, document: values.g_document || null },
        }),
    );
  } catch (e) {
    if (!known(e)) return done(prev, { error: editMessage(e, m), values, keep: true });
    return done(prev, { error: editMessage(e, m), values });
  }
  revalidatePath(`/pasien/${patient}`);
  return done(prev, { ok: m === "add" ? "Wali pasien ditambahkan." : m === "edit" ? "Data wali diperbarui." : "Wali diakhiri." });
}

export async function updateAction(prev: EditState, f: FormData): Promise<EditState> {
  const values: Record<string, string> = Object.fromEntries([...EDIT_FIELDS, ...G_FIELDS, "reason", "kind"].map((k) => [k, str(f, k)]));
  const key = str(f, "key");
  const keyGuardian = str(f, "key_guardian");
  const patient = str(f, "patient");
  const before = parseBefore(str(f, "before"));
  if (!UUID.test(key) || !UUID.test(patient) || !before) return done(prev, { error: EDIT_COPY.ERR_VERSION_CONFLICT, values });
  const g = readGuardian(values);
  if (!g.ok) return done(prev, { error: g.error, values, keep: true });
  if (g.input && !UUID.test(keyGuardian)) return done(prev, { error: EDIT_COPY.ERR_VERSION_CONFLICT, values });
  const after: PatientEdit = {
    full_name: values.full_name, birth_date: values.birth_date, sex: values.sex, religion: values.religion,
    // Left empty while nobody has answered it: the field stays as it is (0226).
    occupation: values.occupation || (NO_OCCUPATION.includes(before.occupation) ? before.occupation : ""),
    education: values.education, marital_status: values.marital_status, address: values.address || null, phone: values.phone,
  };
  const dataChanged = (EDIT_FIELDS as readonly (keyof PatientEdit)[]).some((k) => {
    if (k === "phone") return (normalisePhone(after.phone ?? "") ?? (after.phone || null)) !== before.phone;
    return after[k] !== before[k];
  });
  if (!g.input || dataChanged) {
    if (values.reason.length < 3) return done(prev, { error: EDIT_COPY.reason, values, keep: true });
    if (!(PATIENT_EDIT_KINDS as readonly string[]).includes(values.kind)) return done(prev, { error: EDIT_COPY.kind, values, keep: true });
  }
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return done(prev, { error: EDIT_COPY.ERR_FORBIDDEN, values, keep: true });
  if (staleContext(f, rc.active.context)) return done(prev, { error: STALE_CONTEXT, values, keep: true });
  let changed: string[] = [];
  try {
    await withTenantContext(await appPool(), rc.active.context, async (db) => {
      if (g.input) await writeGuardian(db, keyGuardian, patient, { id: null, fields: g.input });
      if (dataChanged || !g.input) ({ changed } = await updatePatient(db, key, patient, before, after, values.reason, values.kind as PatientEditKind));
    });
  } catch (e) {
    // An unknown outcome may have committed: keep the form's key so a resend replays instead of writing twice.
    if (!known(e)) return done(prev, { error: editMessage(e), values, keep: true });
    return done(prev, { error: editMessage(e), values });
  }
  revalidatePath(`/pasien/${patient}`);
  if (g.input && !dataChanged) return done(prev, { ok: "Wali pasien ditambahkan." });
  return done(prev, { ok: `Data pasien diperbarui (${changed.length} isian berubah).` });
}

// Lengkapi Data: what nobody has answered yet, in one form at the first visit. Only posted fields are filled; an empty one stays open.
const OPEN_FIELDS = ["religion", "occupation", "education", "marital_status", "address"] as const;
export async function completeAction(prev: EditState, f: FormData): Promise<EditState> {
  const values: Record<string, string> = Object.fromEntries([...OPEN_FIELDS, ...G_FIELDS].map((k) => [k, str(f, k)]));
  const keys = { data: str(f, "key"), nik: str(f, "key_nik"), guardian: str(f, "key_guardian") };
  const patient = str(f, "patient");
  const before = parseBefore(str(f, "before"));
  if (!UUID.test(keys.data) || !UUID.test(keys.nik) || !UUID.test(patient) || !before) return done(prev, { error: EDIT_COPY.ERR_VERSION_CONFLICT, values });
  const g = readGuardian(values);
  if (!g.ok) return done(prev, { error: g.error, values, keep: true });
  if (g.input && !UUID.test(keys.guardian)) return done(prev, { error: EDIT_COPY.ERR_VERSION_CONFLICT, values });
  const filled: Partial<PatientEdit> = Object.fromEntries(OPEN_FIELDS.filter((k) => values[k] && values[k] !== NOT_FILLED).map((k) => [k, values[k]]));
  const nik = str(f, "nik");
  if (!nik && Object.keys(filled).length === 0 && !g.input) return done(prev, { error: "Isi dulu data yang sudah ditanyakan ke pasien.", values, keep: true });
  if (nik && !normaliseIdentity("nik", nik)) return done(prev, { error: NIK_COPY.nik_format, values, keep: true });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return done(prev, { error: EDIT_COPY.ERR_FORBIDDEN, values, keep: true });
  if (staleContext(f, rc.active.context)) return done(prev, { error: STALE_CONTEXT, values, keep: true });
  let masked: string | null;
  try {
    ({ masked } = await withTenantContext(await appPool(), rc.active.context, (db) => completePatient(db, keys, rc.active.context.tenantId, patient, before, filled, nik || null, g.input)));
  } catch (e) {
    const reason = (e as { reason?: string }).reason ?? "";
    const unknown = !(e instanceof CommandError || e instanceof GoLiveBlockedError) || (e as CommandError).code === "ERR_IDEMPOTENCY_CONFLICT";
    return done(prev, { error: reason in NIK_COPY && !(reason in EDIT_COPY) ? nikMessage(e) : editMessage(e), values, keep: unknown });
  }
  revalidatePath(`/pasien/${patient}`);
  return done(prev, { ok: masked ? `Data pasien tersimpan. NIK ${masked}.` : "Data pasien tersimpan." });
}

// ── Koreksi NIK (HYG-AUDIT-57, migration 0170) ─────────────────────────────────────────────────────────
// The typed NIK is never kept in the state, a log or the message: after any answer the field is empty again; success names only
// the masked number (the last four digits), as registration shows it.
const NIK_COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk mengoreksi NIK. Minta front office.",
  ERR_NOT_FOUND: "Pasien tidak ditemukan. Muat ulang halaman.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_VERSION_CONFLICT: "Data pasien sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  nik_format: "NIK terdiri dari 16 angka. Periksa lagi.",
  reason: "Tulis alasan atau sumber NIK (minimal 3 huruf).",
  no_change: "NIK yang diisi sama dengan NIK yang tercatat.",
  not_nik: "Pasien ini tidak tercatat dengan NIK.",
  patient_merged: "Data ini sudah digabung ke pasien lain. Lengkapi atau koreksi NIK di profil pasien utama.",
  identity_changed: "NIK pasien ini sudah tercatat atau berubah sejak halaman dibuka. Muat ulang halaman; bila NIK-nya salah, pakai Koreksi NIK.",
  duplicate_identity: "NIK ini sudah tercatat untuk pasien lain. Bila orang yang sama, gabungkan datanya di Gabung Pasien.",
  late_identity_needs_records_officer: "NIK ini dicatat lebih dari 2×24 jam lalu. Koreksinya dilakukan petugas rekam medis atau penanggung jawab klinik (Permenkes 24/2022 Pasal 30).",
};
const nikMessage = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return NIK_COPY[(e as { reason?: string }).reason ?? ""] ?? NIK_COPY[e.code] ?? NIK_COPY.ERR_FORBIDDEN;
  return unsure("profil-pasien nik correction", e, "Koreksi belum pasti tersimpan. Isi ulang NIK dan kirim lagi untuk memastikan, atau muat ulang untuk melihat keadaannya.");
};

export async function correctNikAction(prev: EditState, f: FormData): Promise<EditState> {
  const values = { reason: str(f, "reason") };
  const key = str(f, "key");
  const patient = str(f, "patient");
  if (!UUID.test(key) || !UUID.test(patient)) return done(prev, { error: NIK_COPY.ERR_VERSION_CONFLICT, values });
  if (values.reason.length < 3) return done(prev, { error: NIK_COPY.reason, values, keep: true });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return done(prev, { error: NIK_COPY.ERR_FORBIDDEN, values, keep: true });
  if (staleContext(f, rc.active.context)) return done(prev, { error: STALE_CONTEXT, values, keep: true });
  let masked: string;
  let completed: boolean;
  try {
    ({ masked, completed } = await withTenantContext(await appPool(), rc.active.context, (db) =>
      correctIdentity(db, key, rc.active.context.tenantId, patient, str(f, "nik"), values.reason, str(f, "mode") === "complete" ? "complete" : "correct")));
  } catch (e) {
    // Unknown outcome (or a key already used with another number): keep the key so the same NIK resent replays, never writes twice.
    const unknown = !(e instanceof CommandError || e instanceof GoLiveBlockedError) || (e as CommandError).code === "ERR_IDEMPOTENCY_CONFLICT";
    return done(prev, { error: nikMessage(e), values, keep: unknown });
  }
  revalidatePath(`/pasien/${patient}`);
  return done(prev, { ok: completed ? `NIK pasien dicatat: ${masked}.` : `NIK dikoreksi menjadi ${masked}.` });
}

// ── Ganti BC Pembimbing (HYG-AUDIT-44, migration 0182) ──────────────────────────────────────────────────
// The manager of the active branch asks to replace a plan's guiding BC with a required reason; guiding_bc_replace refuses every other
// role and opens the attribution_correction approval (decided in Persetujuan by the owner or another manager). The key rotates after a
// known answer and is kept after an unknown one, so a resend replays.
const GUIDING_COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya manajer cabang ini yang dapat mengajukan penggantian BC Pembimbing.",
  ERR_NOT_FOUND: "Rencana tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_VERSION_CONFLICT: "Rencana sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  reason: "Tulis alasan penggantian (3 sampai 500 huruf).",
  same_bc: "BC yang dipilih sudah menjadi BC Pembimbing rencana ini.",
  not_a_bc: "Pilih staf yang berperan BC.",
  pending: "Penggantian lain untuk rencana ini masih menunggu persetujuan.",
  no_active: "Rencana ini belum punya BC Pembimbing. BC memilihnya di halaman Pendampingan.",
  plan_closed: "Rencana sudah ditutup. Muat ulang halaman.",
};
const guidingMessage = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return GUIDING_COPY[(e as { reason?: string }).reason ?? ""] ?? GUIDING_COPY[e.code] ?? GUIDING_COPY.ERR_FORBIDDEN;
  return unsure("profil-pasien guiding bc replace", e, "Pengajuan belum pasti tersimpan. Kirim ulang untuk memastikan, atau muat ulang untuk melihat keadaannya.");
};
export async function replaceGuidingAction(prev: EditState, f: FormData): Promise<EditState> {
  const values = { staff: str(f, "staff"), reason: str(f, "reason") };
  const key = str(f, "key");
  const patient = str(f, "patient");
  const plan = str(f, "plan");
  if (!UUID.test(key) || !UUID.test(patient) || !UUID.test(plan)) return done(prev, { error: GUIDING_COPY.ERR_VERSION_CONFLICT, values });
  if (!UUID.test(values.staff)) return done(prev, { error: GUIDING_COPY.not_a_bc, values, keep: true });
  if (values.reason.length < 3 || values.reason.length > 500) return done(prev, { error: GUIDING_COPY.reason, values, keep: true });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return done(prev, { error: GUIDING_COPY.ERR_FORBIDDEN, values, keep: true });
  if (staleContext(f, rc.active.context)) return done(prev, { error: STALE_CONTEXT, values, keep: true });
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => replaceGuidingBc(db, key, plan, values.staff, values.reason));
  } catch (e) {
    if (!known(e)) return done(prev, { error: guidingMessage(e), values, keep: true });
    // A known refusal may mean the plan changed meanwhile (another replacement pending): re-render to show the current state.
    revalidatePath(`/pasien/${patient}`);
    return done(prev, { error: guidingMessage(e), values });
  }
  revalidatePath(`/pasien/${patient}`);
  return done(prev, { ok: "Penggantian BC Pembimbing diajukan. Menunggu persetujuan di Persetujuan." });
}

// Pikir Dulu and Jangan Ditawari Lagi (CF-4, 0499): what the patient said about a running plan. The database decides who, which plan and which day.
export async function planChoiceAction(prev: ConsentState, f: FormData): Promise<ConsentState> {
  const plan = str(f, "plan");
  const kind = str(f, "kind");
  const until = str(f, "until_on");
  const item = str(f, "item");
  const values = { until_on: until };
  if (!UUID.test(plan) || !["think", "silent", "offer"].includes(kind) || (kind !== "think" && !UUID.test(item))) return stay(prev, { error: COPY.ERR_INVALID_INPUT, values });
  if (kind === "think" && !/^\d{4}-\d{2}-\d{2}$/.test(until)) return stay(prev, { error: COPY.until_on, values });
  const choice: PlanChoice = kind === "think" ? { kind, until_on: until } : { kind: kind as "silent" | "offer", plan_item_id: item };
  const ok = kind === "think" ? `Dicatat. Pasien masuk Tindak Lanjut pada ${shortDay(until)}.` : kind === "silent" ? "Dicatat. Item ini tidak ditawarkan lagi." : "Dicatat. Item ini boleh ditawarkan lagi.";
  return write(prev, f, async (db, key) => { await notePlanChoice(db, key, str(f, "patient"), plan, choice); return { ok: true }; }, ok, values);
}
