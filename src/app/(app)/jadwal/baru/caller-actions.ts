"use server";
// Pasien baru lewat telepon (GAPS N03.6, owner question 12): front office and central CS register a caller from Buat Janji with name, phone,
// birth date and sex. patient_register_caller (0226) decides role, branch, duplicates and the age. Nothing typed is written to a log.
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { SESSION_LOCKED, STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { recordSource } from "../../../../modules/crm/sources/sources";
import { isPatientSource } from "../../../../modules/crm/sources/labels";
import { type Match, normalisePhone, registerCaller } from "../../../../modules/patients/patients";
import { maskPhone } from "../../../../modules/patients/search/search";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { known } from "../../kasir/retry";
import { logFailure } from "../../../../lib/log";

export type CallerState = { error?: string; fields?: Record<string, string>; matches?: Match[]; patient?: Match; minor?: boolean; n?: number };

const BIRTH = "Isi tanggal lahir yang benar.";
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Pasien baru didaftarkan oleh front office cabang ini atau CS pusat.",
  ERR_NOT_FOUND: "Cabang tidak ditemukan. Muat ulang halaman.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_INVALID_INPUT: "Ada data pasien yang belum benar. Periksa lagi.",
  minor_full_form: "Pasien di bawah 18 tahun didaftarkan lewat formulir lengkap, bersama walinya.",
  golive: "Klinik belum mulai beroperasi. Pendaftaran pasien dibuka setelah persiapan selesai.",
};

export async function callerAction(prev: CallerState, f: FormData): Promise<CallerState> {
  const done = (s: CallerState): CallerState => ({ ...s, n: (prev.n ?? 0) + 1 });
  // Nothing reached the database: the key stays (HYG-AUDIT-95), and so does the question about a similar patient, whose answer is part of the request.
  const stay = (s: CallerState): CallerState => ({ ...s, matches: prev.matches, n: prev.n ?? 0 });
  const x = { full_name: str(f, "full_name"), birth_date: str(f, "birth_date"), sex: str(f, "sex"), phone: str(f, "phone"), branch_id: str(f, "branch") };
  const phone = normalisePhone(x.phone);
  const fields: Record<string, string> = {
    ...(x.full_name.length < 2 || x.full_name.length > 120 ? { full_name: "Isi nama lengkap." } : {}),
    ...(phone ? {} : { phone: "Nomor HP belum benar. Contoh: 081234567890." }),
    ...(/^\d{4}-\d{2}-\d{2}$/.test(x.birth_date) ? {} : { birth_date: BIRTH }),
    ...(x.sex === "female" || x.sex === "male" ? {} : { sex: "Pilih jenis kelamin." }),
  };
  const source = str(f, "source");
  if (source && !isPatientSource(source)) fields.source = "Pilih jawaban dari daftar, atau kosongkan.";
  if (Object.keys(fields).length > 0) return stay({ error: "Data pasien belum lengkap.", fields });
  const key = str(f, "key");
  if (!UUID.test(key)) return done({ error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(x.branch_id)) return stay({ error: COPY.ERR_NOT_FOUND });
  const rc = await requestContext();
  // In place: the appointment beside this form may be half filled.
  if (rc.kind === "redirect" && rc.to === "/terkunci") return stay({ error: SESSION_LOCKED });
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay({ error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay({ error: STALE_CONTEXT });
  const decision = str(f, "decision") === "new" ? "new" : null;
  try {
    const r = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      const saved = await registerCaller(db, key, x, decision);
      // Tahu klinik dari mana? (0377), in the same transaction; the same answer sent again records nothing more
      if (saved.ok && isPatientSource(source)) await recordSource(db, crypto.randomUUID(), { patientId: saved.patientId, source });
      return saved;
    });
    if (!r.ok) return done({ matches: r.matches });
    return done({ patient: { id: r.patientId, mrn: r.mrn, fullName: x.full_name, birthYear: Number(x.birth_date.slice(0, 4)), maskedPhone: maskPhone(phone) } });
  } catch (e) {
    if (e instanceof GoLiveBlockedError) return done({ error: COPY.golive });
    if (e instanceof CommandError) {
      const reason = (e as { reason?: string }).reason ?? "";
      if (reason === "birth date") return done({ error: BIRTH, fields: { birth_date: BIRTH } });
      return (known(e) ? done : stay)({ error: reason.startsWith("real_patient_gate") ? COPY.golive : COPY[reason] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN, minor: reason === "minor_full_form" });
    }
    logFailure("janji-baru: caller failed", e);
    // Unknown outcome: the same button sends the same request under the same key, and the stored answer comes back.
    return stay({ error: `Pasien belum pasti tersimpan. Tekan ${decision ? "Orang lain, simpan pasien baru" : "tombol simpan"} sekali lagi. Data tidak akan tercatat dua kali.` });
  }
}
