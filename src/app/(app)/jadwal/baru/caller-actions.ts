"use server";
// Pasien baru lewat telepon (GAPS N03.6, owner question 12): front office and central CS register a caller from Buat Janji with name, phone,
// birth date and sex. patient_register_caller (0226) decides role, branch, duplicates and the age. Nothing typed is written to a log.
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { SESSION_LOCKED, STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type Match, normalisePhone, registerCaller } from "../../../../modules/patients/patients";
import { maskPhone } from "../../../../modules/patients/search/search";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";

export type CallerState = { error?: string; fields?: Record<string, string>; matches?: Match[]; patient?: Match; minor?: boolean; n?: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const BIRTH = "Isi tanggal lahir yang benar.";
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya front office cabang ini dan CS pusat yang mendaftarkan pasien dari sini.",
  ERR_NOT_FOUND: "Cabang tidak ditemukan. Muat ulang halaman.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak menerima pasien baru.",
  ERR_IDEMPOTENCY_CONFLICT: "Data ini sudah dikirim dengan isi lain. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian pasien.",
  minor_full_form: "Pasien di bawah 18 tahun didaftarkan lewat formulir lengkap, bersama walinya.",
  golive: "Klinik belum mulai beroperasi. Pendaftaran pasien dibuka setelah persiapan selesai.",
};

export async function callerAction(prev: CallerState, f: FormData): Promise<CallerState> {
  const done = (s: CallerState): CallerState => ({ ...s, n: (prev.n ?? 0) + 1 });
  const x = { full_name: str(f, "full_name"), birth_date: str(f, "birth_date"), sex: str(f, "sex"), phone: str(f, "phone"), branch_id: str(f, "branch") };
  const phone = normalisePhone(x.phone);
  const fields: Record<string, string> = {
    ...(x.full_name.length < 2 || x.full_name.length > 120 ? { full_name: "Isi nama lengkap." } : {}),
    ...(phone ? {} : { phone: "Nomor HP tidak valid. Contoh: 081234567890." }),
    ...(/^\d{4}-\d{2}-\d{2}$/.test(x.birth_date) ? {} : { birth_date: BIRTH }),
    ...(x.sex === "female" || x.sex === "male" ? {} : { sex: "Pilih jenis kelamin." }),
  };
  if (Object.keys(fields).length > 0) return done({ error: "Data pasien belum lengkap.", fields });
  const key = str(f, "key");
  if (!UUID.test(key) || !UUID.test(x.branch_id)) return done({ error: COPY.ERR_NOT_FOUND });
  const rc = await requestContext();
  // In place: the appointment beside this form may be half filled.
  if (rc.kind === "redirect" && rc.to === "/terkunci") return done({ error: SESSION_LOCKED });
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return done({ error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return done({ error: STALE_CONTEXT });
  try {
    const r = await withTenantContext(await appPool(), rc.active.context, (db) => registerCaller(db, key, x, str(f, "decision") === "new" ? "new" : null));
    if (!r.ok) return done({ matches: r.matches });
    return done({ patient: { id: r.patientId, mrn: r.mrn, fullName: x.full_name, birthYear: Number(x.birth_date.slice(0, 4)), maskedPhone: maskPhone(phone) } });
  } catch (e) {
    if (e instanceof GoLiveBlockedError) return done({ error: COPY.golive });
    if (e instanceof CommandError) {
      const reason = (e as { reason?: string }).reason ?? "";
      if (reason === "birth date") return done({ error: BIRTH, fields: { birth_date: BIRTH } });
      return done({ error: reason.startsWith("real_patient_gate") ? COPY.golive : COPY[reason] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN, minor: reason === "minor_full_form" });
    }
    console.error("janji-baru: caller failed", { error: e instanceof Error ? e.name : "unknown" });
    // Unknown outcome: n stays, so the form keeps its key and pressing again replays.
    return { ...prev, error: "Belum pasti tersimpan. Tekan Simpan sekali lagi; pasien tidak akan tercatat dua kali.", fields: undefined, matches: undefined, minor: undefined };
  }
}
