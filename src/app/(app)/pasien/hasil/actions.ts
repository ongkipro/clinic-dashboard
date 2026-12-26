"use server";
// Hasil Perawatan (CF-11): keep an agreed picture, take it for one place, write that it is down, stop it. The database asks the consent again each time.
import { addResult, PICTURE_MAX, resultDown, stopResult, takeResult } from "../../../../modules/clinical/results/results";
import { type Place, PLACES } from "../../../../modules/clinical/results/words";
import { DATE, type PaperState, runPaper, stay, str, UUID } from "../../pelimpahan/run";

const reasons = {
  no_consent: "Izin publikasi pasien belum ada atau sudah dicabut. Catat izinnya dulu.",
  under_age: "Pasien di bawah 18 tahun. Gambarnya tidak dapat disimpan.",
  intimate: "Foto area pribadi tidak dapat disimpan sebagai contoh.",
  area_unknown: "Tandai dulu apa yang terlihat di kedua foto, lalu ulangi.",
  photo_gone: "Salah satu foto tidak ada lagi. Muat ulang halaman.",
  photo_order: "Foto sebelum harus lebih dulu dari foto sesudah.",
  ends_on: "Pilih tanggal berakhir mulai besok, paling lama 5 tahun.",
  treatment: "Pilih tindakan yang pernah selesai dikerjakan untuk pasien ini.",
  picture: "Gambarnya belum terbentuk. Muat ulang halaman, lalu ulangi.",
  picture_cut: "Gambar tidak terkirim utuh, jadi belum disimpan. Tekan Simpan Gambar sekali lagi.",
  picture_closed: "Izin gambar ini sudah berakhir atau dicabut. Muat ulang halaman.",
  download_off: "Unduhan belum dibuka. Owner membukanya di Pengaturan, bagian Klinis.",
  place: "Pasien tidak mengizinkan tempat itu.",
  already_down: "Sudah dicatat diturunkan.",
  already_stopped: "Gambar ini sudah dihentikan.",
};
const PATIENT = "/pasien/[id]/hasil";
export async function addResultAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [patient, before, after, item, ends] = ["patient", "before", "after", "item", "ends_on"].map((k) => str(f, k));
  const places = f.getAll("place").filter((x): x is Place => typeof x === "string" && Object.hasOwn(PLACES, x));
  const file = f.get("picture");
  if (![patient, before, after].every((x) => UUID.test(x))) return stay(p, "Foto tidak ditemukan. Muat ulang halaman.");
  if (!UUID.test(item)) return stay(p, "Pilih tindakannya.");
  if (!DATE.test(ends)) return stay(p, "Pilih tanggal izin berakhir.");
  if (str(f, "agreed") !== "1") return stay(p, "Tunjukkan gambarnya ke pasien, lalu centang persetujuannya.");
  if (!(file instanceof Blob) || file.size < 1 || file.size > PICTURE_MAX) return stay(p, reasons.picture);
  const bytes = Buffer.from(await file.arrayBuffer());
  return runPaper(p, f, "Gambar disimpan di Hasil Perawatan.", { path: PATIENT, reasons }, (db, key) =>
    addResult(db, key, patient, { before, after, itemId: item, eyesCovered: str(f, "eyes") === "1", places, endsOn: ends, agreed: true }, bytes));
}
export async function stopResultAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [id, reason] = ["result", "reason"].map((k) => str(f, k));
  if (!UUID.test(id)) return stay(p, "Gambar tidak ditemukan. Muat ulang halaman.");
  if (reason.length < 3 || reason.length > 300) return stay(p, "Tulis alasannya, 3 sampai 300 huruf.");
  return runPaper(p, f, "Gambar dihentikan dan tidak ditampilkan lagi.", { path: PATIENT, reasons }, (db, key) => stopResult(db, key, id, reason));
}
export type TakeState = PaperState & { href?: string };
export async function takeResultAction(p: TakeState, f: FormData): Promise<TakeState> {
  const [id, place, note] = ["result", "place", "note"].map((k) => str(f, k));
  if (!UUID.test(id)) return stay(p, "Gambar tidak ditemukan. Muat ulang halaman.");
  if (!Object.hasOwn(PLACES, place)) return stay(p, "Pilih tempatnya.");
  if (note.length < 3 || note.length > 200) return stay(p, "Tulis di mana gambar akan dipasang, 3 sampai 200 huruf.");
  let use = "";
  const s = await runPaper(p, f, "Tempatnya dicatat. Unduh gambarnya dalam 10 menit.", { path: "/pasien/hasil", reasons }, async (db, key) => { use = (await takeResult(db, key, id, place as Place, note)).useId; });
  return s.ok && use ? { ...s, href: `/pasien/hasil/gambar/${id}?unduh=${use}` } : s;
}
export async function resultDownAction(p: PaperState, f: FormData): Promise<PaperState> {
  const use = str(f, "use");
  if (!UUID.test(use)) return stay(p, "Data tidak ditemukan. Muat ulang halaman.");
  return runPaper(p, f, "Dicatat sudah diturunkan.", { path: str(f, "from") === "patient" ? PATIENT : "/pasien/hasil", reasons }, (db, key) => resultDown(db, key, use));
}
