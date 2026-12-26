"use server";
// Surat Kompetensi actions (0231; CLINICAL-32): a doctor's additional-competence letter, and how many places outside this clinic the doctor states.
import { parseWholeId } from "../../../../modules/import/sheet";
import { recordCompetence, setPracticePlaces } from "../../../../modules/safety/delegation";
import { DATE, type PaperState, runPaper, stay, str, UUID } from "../../pelimpahan/run";

const o = { path: "/staf/kompetensi", reasons: { number: "Tulis nomor surat, 2 sampai 80 huruf.", issuer: "Tulis penerbit surat, 2 sampai 120 huruf.", expires_on: "Pilih tanggal berakhir.", outside: "Isi angka 0 sampai 20." } };

export async function letterAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [staff, number, issuer, expiresOn] = ["staff", "number", "issuer", "expires_on"].map((k) => str(f, k));
  if (!UUID.test(staff)) return stay(p, "Dokter tidak ditemukan. Muat ulang halaman.");
  if (number.length < 2) return stay(p, o.reasons.number);
  if (issuer.length < 2) return stay(p, o.reasons.issuer);
  if (!DATE.test(expiresOn)) return stay(p, o.reasons.expires_on);
  return runPaper(p, f, "Surat kompetensi dicatat.", o, (db, key) => recordCompetence(db, key, staff, { number, issuer, expiresOn }));
}
export async function placesAction(p: PaperState, f: FormData): Promise<PaperState> {
  const staff = str(f, "staff");
  const outside = parseWholeId(str(f, "outside"), 20);
  if (!UUID.test(staff)) return stay(p, "Dokter tidak ditemukan. Muat ulang halaman.");
  if (outside === null) return stay(p, o.reasons.outside);
  return runPaper(p, f, "Tempat praktik dicatat.", o, (db, key) => setPracticePlaces(db, key, staff, outside));
}
