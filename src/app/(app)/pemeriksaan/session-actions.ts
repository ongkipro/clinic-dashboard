"use server";
// Pakai Titik Ini sebagai Awal: the points of an earlier session of the same patient into the doctor's own open draft (marks_from_session).
import { revalidatePath } from "next/cache";
import { marksFromSession } from "../../../modules/treatment/points";
import { act, type Answer, refuse, text, UUID } from "./action-context";

const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya dokter pemeriksanya yang mengubah peta ini.", ERR_NOT_FOUND: "Sesi atau pemeriksaan ini tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Pemeriksaan ini sudah tidak bisa diubah. Muat ulang halaman.", ERR_INVALID_INPUT: "Titik sesi ini tidak dapat dipakai. Muat ulang halaman.",
  ERR_TENANT_SUSPENDED: "Belum bisa disimpan: klinik belum dibuka atau layanannya sedang dihentikan. Hubungi Owner.", ERR_IDEMPOTENCY_CONFLICT: "Permintaan ini sudah dikirim dengan isi lain. Muat ulang halaman.",
  points_present: "Semua titik sesi ini sudah ada di peta hari ini.",
};
export async function sessionMarksAction(p: Answer, f: FormData): Promise<Answer> {
  const [visit, exam, execution] = [text(f, "visit"), text(f, "exam"), text(f, "execution")];
  if (![visit, exam, execution].every((x) => UUID.test(x))) return refuse(p, COPY.ERR_NOT_FOUND);
  const r = await act(p, f, (x) => `${(x as { added: number }).added} titik masuk ke peta hari ini. Periksa dosisnya sebelum menandatangani.`, COPY, (db, key) => marksFromSession(db, key, exam, execution));
  if (r.ok) revalidatePath(`/pemeriksaan/${visit}`);
  return r;
}
