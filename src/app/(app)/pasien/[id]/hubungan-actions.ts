"use server";
// Catatan Layanan (patient_wishes_set) and Catat Kontak (patient_contact_add), FF-6.
import { revalidatePath } from "next/cache";
import { addContact, type ContactInput, setPatientWishes, type WishInput } from "../../../../modules/patients/contact/contact";
import { DATE, type PaperState, runPaper, stay, str, UUID } from "../../pelimpahan/run";

const reasons = {
  wishes_changed: "Catatan ini baru diubah di layar lain. Muat ulang halaman.", special_guest: "Tanda Tamu khusus hanya diubah oleh manajer atau Owner.",
  call_or_not: "Pasien minta jangan ditelepon, jadi pengingatnya tidak bisa lewat telepon.", wishes: "Periksa lagi isian. Catatan 3 sampai 140 huruf.",
  "person not found": "Petugas itu tidak bertugas di cabang ini. Pilih yang lain.", next_on: "Pilih tanggal menghubungi lagi, mulai hari ini.", contact: "Periksa lagi isian. Catatan 3 sampai 200 huruf.",
};
export async function wishesAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [patient, branch, seen, staff, reminder, note] = ["patient", "branch", "seen", "staff", "reminder", "note"].map((k) => str(f, k));
  if (!UUID.test(patient) || !UUID.test(branch) || (seen && !UUID.test(seen))) return stay(p, "Pasien tidak ditemukan. Muat ulang halaman.");
  if (note && note.length < 3) return stay(p, reasons.wishes);
  const w: WishInput = { staffId: UUID.test(staff) ? staff : null, closedRoom: f.has("closedRoom"), noCalls: f.has("noCalls"), reminder: reminder as WishInput["reminder"], special: str(f, "special") === "1", note: note || null };
  return runPaper(p, f, "Catatan layanan tersimpan.", { path: "/pasien/[id]", reasons }, (db, key) => setPatientWishes(db, key, patient, branch, seen || null, w));
}
export async function contactAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [patient, branch, channel, result, next, note] = ["patient", "branch", "channel", "result", "next", "note"].map((k) => str(f, k));
  if (!UUID.test(patient) || !UUID.test(branch)) return stay(p, "Pasien tidak ditemukan. Muat ulang halaman.");
  if (!channel) return stay(p, "Pilih lewat apa pasien dihubungi.");
  if (!result) return stay(p, "Pilih hasilnya.");
  const again = result === "minta_dihubungi_lagi";
  if (again && !DATE.test(next)) return stay(p, reasons.next_on);
  if (note && note.length < 3) return stay(p, reasons.contact);
  const s = await runPaper(p, f, "Kontak tercatat.", { path: "/pasien/[id]", reasons }, (db, key) => addContact(db, key, patient, branch, { channel: channel as ContactInput["channel"], result: result as ContactInput["result"], nextOn: again ? next : null, note: note || null }));
  if (s.ok) revalidatePath("/jadwal/daftar"); // Hubungi Lagi above the calls of Besok
  return s;
}
