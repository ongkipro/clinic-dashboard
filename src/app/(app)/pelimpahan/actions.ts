"use server";
// Pelimpahan Tindakan actions (0231; CLINICAL-31): record and withdraw a written delegation, set from when a missing one holds the start, and the doctor's
// confirmation of a finished delegated treatment.
import { CATEGORY_LABEL } from "../../../modules/catalog/service/labels";
import { confirmTreatment, recordDelegation, revokeDelegation, setDelegationHold } from "../../../modules/safety/delegation";
import { DATE, type PaperState, runPaper, stay, str, UUID } from "./run";

const reasons: Record<string, string> = {
  not_delegable: "Jenis tindakan ini tidak boleh dilimpahkan ke staf ini. Dokter yang melakukannya.",
  own_delegation: "Pelimpahan untuk diri sendiri dicatat oleh dokter yang melimpahkan.",
  doctor: "Pilih dokter cabang ini yang STR dan SIP-nya masih berlaku.",
  valid_until: "Tanggal berakhir tidak boleh sudah lewat, mendahului tanggal mulai, atau lebih dari satu tahun sejak tanggal mulai.",
  paper_ref: "Tulis nomor atau tempat menyimpan surat, 2 sampai 200 huruf.",
  reason: "Tulis alasannya, paling sedikit 3 huruf.",
  from: "Tanggal mulai tidak boleh di masa lalu.",
  note: "Catatan paling sedikit 3 huruf.",
  delegation_revoked: "Surat pelimpahan ini sudah dicabut.",
  treatment_confirmed: "Tindakan ini sudah dikonfirmasi dokter.",
  not_delegated: "Tindakan ini belum selesai atau tidak dilakukan dengan supervisi.",
};
const o = { path: "/pelimpahan", reasons };

export async function delegationAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [staffId, category, validFrom, validUntil, paperRef, doctor] = ["staff", "category", "valid_from", "valid_until", "paper_ref", "doctor"].map((k) => str(f, k));
  if (!UUID.test(staffId)) return stay(p, "Pilih staf yang menerima pelimpahan.");
  if (!(category in CATEGORY_LABEL)) return stay(p, "Pilih jenis tindakan.");
  if (f.has("doctor") && !UUID.test(doctor)) return stay(p, reasons.doctor);
  if (!DATE.test(validFrom) || !DATE.test(validUntil)) return stay(p, "Pilih tanggal mulai dan tanggal berakhir.");
  if (paperRef.length < 2) return stay(p, reasons.paper_ref);
  return runPaper(p, f, "Pelimpahan dicatat.", o, (db, key, branch) => recordDelegation(db, key, branch, { staffId, category, validFrom, validUntil, paperRef, doctorId: doctor || undefined }));
}
export async function revokeAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [id, reason] = [str(f, "delegation"), str(f, "reason")];
  if (!UUID.test(id)) return stay(p, "Pelimpahan tidak ditemukan. Muat ulang halaman.");
  if (reason.length < 3) return stay(p, reasons.reason);
  return runPaper(p, f, "Pelimpahan dicabut.", o, (db, key) => revokeDelegation(db, key, id, reason));
}
export async function holdAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [mode, from, reason] = [str(f, "mode"), str(f, "from"), str(f, "reason")];
  if (mode !== "warn" && mode !== "hold") return stay(p, "Pilih aturannya.");
  if (mode === "hold" && !DATE.test(from)) return stay(p, "Pilih tanggal mulai berlaku.");
  if (reason.length < 3) return stay(p, reasons.reason);
  return runPaper(p, f, "Aturan disimpan.", o, (db, key, branch) => setDelegationHold(db, key, branch, mode === "hold" ? from : null, reason));
}
export async function confirmAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [execution, note] = [str(f, "execution"), str(f, "note")];
  if (!UUID.test(execution)) return stay(p, "Tindakan tidak ditemukan. Muat ulang halaman.");
  if (note && note.length < 3) return stay(p, reasons.note);
  return runPaper(p, f, "Tindakan dikonfirmasi.", o, (db, key) => confirmTreatment(db, key, execution, note || undefined));
}
