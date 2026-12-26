"use server";
// Jarak Perawatan (rulebook 116, 0258): the responsible doctor confirms the numbers of one service. Empty fields take the rule back. Nothing is filled in here.
import type { Moment } from "../../../../../modules/treatment/intervals";
import { setIntervalRule } from "../../../../../modules/treatment/intervals";
import { DATE, type PaperState, runPaper, stay, str, UUID } from "../../../pelimpahan/run";

const NUMBER = /^\d{1,3}$/;
export async function intervalAction(p: PaperState, f: FormData): Promise<PaperState> {
  const item = str(f, "item"), days = str(f, "min_days"), source = str(f, "source"), from = str(f, "from"), seen = str(f, "seen");
  if (!UUID.test(item)) return stay(p, "Layanan tidak ditemukan. Muat ulang halaman.");
  if (days && (!NUMBER.test(days) || Number(days) < 1 || Number(days) > 730)) return stay(p, "Jarak minimal ditulis 1 sampai 730 hari, atau dikosongkan.");
  const moments: Moment[] = [];
  for (const i of [1, 2, 3]) {
    const day = str(f, `day${i}`), by = str(f, `by${i}`);
    if (!day && !by) continue;
    if (!NUMBER.test(day) || Number(day) < 1 || Number(day) > 365) return stay(p, `Tindak lanjut ${i}: tulis hari ke-1 sampai ke-365.`);
    if (by !== "telepon" && by !== "kontrol") return stay(p, `Tindak lanjut ${i}: pilih telepon atau kontrol.`);
    if (moments.some((m) => m.day === Number(day) && m.by === by)) return stay(p, `Tindak lanjut ${i} sama dengan yang lain.`);
    moments.push({ day: Number(day), by });
  }
  const some = days !== "" || moments.length > 0;
  if (some && (source.length < 3 || source.length > 300)) return stay(p, "Tulis sumber angkanya, misalnya manual alat (minimal 3 huruf).");
  if (!some && !seen) return stay(p, "Belum ada angka yang diisi.");
  if (!DATE.test(from)) return stay(p, "Pilih tanggal mulai berlaku.");
  if (str(f, "agree") !== "on") return stay(p, "Centang pernyataan di bawah formulir.");
  return runPaper(p, f, some ? "Angka dikonfirmasi." : "Angka dikosongkan.", {
    path: `/layanan/${item}`, reasons: { doctor_licence: "Angka klinis dikonfirmasi oleh dokter dengan STR dan SIP yang berlaku.", interval_changed: "Angka layanan ini sudah diubah orang lain. Muat ulang halaman.", effective_from: "Tanggal mulai paling cepat hari ini, paling lama satu tahun lagi." },
  }, (db, key) => setIntervalRule(db, key, item, { minDays: days ? Number(days) : null, moments, source: some ? source : null, from, seen: seen || null }));
}
