"use server";
// Kehadiran actions (PF-1, 0480): correct the hours of somebody with a reason, pair and revoke the screen of a branch. Each refuses a form rendered in another
// context first (HYG-009 B2-1), carries the form's idempotency key (rotated after an answer: n) and lets the database decide authority and hours.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { correctAttendance, pairScreen, revokeScreen } from "../../../../modules/attendance/attendance";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { nAfter } from "../../kasir/retry";

// `link`: the address of a paired screen, in this answer only.
export type AttendanceState = { error?: string; ok?: string; n?: number; fields?: Record<string, string>; link?: string };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Kehadiran staf hanya diubah Owner, Admin Pusat, atau Manajer cabang ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
// the reason of the database -> its words and, where there is one, the field they belong to
const REASON: Record<string, [string, string?]> = {
  own_attendance: ["Kehadiran Anda sendiri dikoreksi orang lain. Minta Owner atau Admin Pusat."],
  attendance_date: ["Yang bisa dikoreksi hanya hari ini dan 92 hari ke belakang.", "date"],
  reason: ["Tulis alasan, 3 sampai 500 huruf.", "reason"],
  attendance_came: ["Isi jam datang, atau centang Tidak datang.", "came"],
  attendance_future: ["Jam ini belum lewat. Isi jam yang sudah terjadi.", "came"],
  attendance_same: ["Jamnya sama dengan yang sudah tercatat, jadi tidak ada yang diubah."],
  attendance_overlap: ["Orang ini sudah punya catatan kehadiran lain pada jam itu. Koreksi catatan yang itu."],
  "staff not found": ["Staf ini tidak bertugas di cabang ini.", "staff"],
  label: ["Beri nama layar, 2 sampai 60 huruf.", "label"],
  already_revoked: ["Layar ini sudah dicabut. Muat ulang halaman."],
};
const next = (p: AttendanceState, s: AttendanceState): AttendanceState => ({ ...s, n: (p.n ?? 0) + 1 });
const said = ([error, field]: [string, string?]): AttendanceState => ({ error, ...(field ? { fields: { [field]: error } } : {}) });
// A refusal before the database and an unknown outcome keep n, so the same key is sent again (HYG-AUDIT-95).
const stay = (p: AttendanceState, why: [string, string?]): AttendanceState => ({ ...said(why), n: p.n ?? 0 });
const refusal = (e: unknown): AttendanceState => {
  if (e instanceof GoLiveBlockedError) return { error: "Data sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu." };
  if (e instanceof CommandError) return said(REASON[(e as { reason?: string }).reason ?? ""] ?? [COPY[e.code] ?? COPY.ERR_FORBIDDEN]);
  return { error: unsure("kehadiran", e) };
};
async function run(p: AttendanceState, f: FormData, fn: (db: Db, key: string) => Promise<AttendanceState>): Promise<AttendanceState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, [COPY.ERR_FORBIDDEN]);
  if (staleContext(f, rc.active.context)) return stay(p, [STALE_CONTEXT]);
  let s: AttendanceState;
  try {
    s = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    return { ...refusal(e), n: nAfter(p, e) };
  }
  revalidatePath("/staf/kehadiran", "layout");
  return next(p, s);
}

export async function correctAction(p: AttendanceState, f: FormData): Promise<AttendanceState> {
  const [id, branch, staff, date, came, left, reason] = ["attendance", "branch", "staff", "date", "came", "left", "reason"].map((k) => str(f, k));
  const absent = str(f, "absent") === "1";
  if (!UUID.test(branch) || id && !UUID.test(id)) return stay(p, [COPY.ERR_INVALID_INPUT]);
  if (!UUID.test(staff)) return stay(p, ["Pilih staf.", "staff"]);
  if (!DAY.test(date)) return stay(p, ["Isi tanggalnya.", "date"]);
  if (!absent && !TIME.test(came)) return stay(p, REASON.attendance_came);
  if (!absent && left && !TIME.test(left)) return stay(p, ["Isi jam pulang, contoh 17.00, atau kosongkan.", "left"]);
  if (reason.length < 3 || reason.length > 500) return stay(p, REASON.reason);
  return run(p, f, async (db, key) => {
    await correctAttendance(db, key, { id: id || null, branchId: branch, staffId: staff, date, came: absent ? null : came, left: absent ? null : left || null, reason });
    return { ok: "Kehadiran dikoreksi." };
  });
}
export async function pairAction(p: AttendanceState, f: FormData): Promise<AttendanceState> {
  const [branch, label] = [str(f, "branch"), str(f, "label")];
  if (!UUID.test(branch)) return stay(p, [COPY.ERR_NOT_FOUND]);
  if (label.length < 2 || label.length > 60) return stay(p, REASON.label);
  return run(p, f, async (db, key) => {
    const s = await pairScreen(db, key, branch, label);
    return s.token ? { ok: "Layar dipasangkan. Buka tautan ini di layarnya sekarang, karena hanya tampil sekali.", link: `${process.env.APP_URL ?? ""}/layar-kehadiran/${s.token}` }
      : { ok: "Layar ini sudah dipasangkan, tetapi tautannya hanya tampil sekali. Bila tautannya belum disimpan, cabut layarnya lalu pasangkan lagi." };
  });
}
export async function revokeAction(p: AttendanceState, f: FormData): Promise<AttendanceState> {
  const screen = str(f, "screen");
  if (!UUID.test(screen)) return stay(p, [COPY.ERR_NOT_FOUND]);
  return run(p, f, async (db, key) => {
    await revokeScreen(db, key, screen);
    return { ok: "Layar dicabut." };
  });
}
