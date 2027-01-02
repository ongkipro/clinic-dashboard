"use server";
// Catat Alat dan Setelan (0231, 0487; CLINICAL-22, C12): one line per area, in fields where the device type has them; a correction is a new line.
import { revalidatePath } from "next/cache";
import { recordDeviceCounts, recordDeviceLine, recordDeviceLines } from "../../../modules/safety/delegation";
import { type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";
import { areasOf, countsOf, TYPE_CHANGED } from "./device-areas";

const PATH = "/ruang/[visitId]";
const reasons = {
  strength_unchecked: "Ada angka yang jauh berbeda dari sesi lalu. Cek layar alat, lalu centang \"Angka ini benar\".", counts: "Isi jumlah dengan angka di atas nol, tanpa koma.",
  area: "Tulis area yang dikerjakan, 2 sampai 120 huruf.", settings: "Periksa setelan alat. Isi paling sedikit satu angka.", areas: "Isi paling sedikit satu area.",
  copied_unconfirmed: "Centang \"Ini yang dipakai hari ini\" di setiap area yang disalin dari sesi lalu.",
  device_line_late: "Setelan hanya dapat dicatat sampai 7 hari setelah tindakan dimulai.", device_line_corrected: "Catatan ini sudah dikoreksi. Muat ulang halaman.",
  device_type_changed: TYPE_CHANGED,
};
export async function deviceLineAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [execution, deviceId, corrects] = ["execution", "device", "corrects"].map((k) => str(f, k));
  if (!UUID.test(execution)) return stay(p, "Tindakan tidak ditemukan. Muat ulang halaman.");
  if (!UUID.test(deviceId)) return stay(p, "Pilih alat yang dipakai.");
  const r = areasOf(str(f, "type"), str(f, "areas"));
  if ("error" in r) return stay(p, r.error);
  const o = { path: PATH, reasons };
  const answer = corrects
    ? await runPaper(p, f, "Koreksi setelan dicatat.", o, (db, key) => recordDeviceLine(db, key, execution, { deviceId, ...r.areas[0], corrects }))
    : await runPaper(p, f, r.areas.length > 1 ? `Alat dan setelan ${r.areas.length} area dicatat.` : "Alat dan setelan dicatat.", o, (db, key) => recordDeviceLines(db, key, execution, deviceId, r.areas));
  // The sheet did not know the earlier value (an old tab, a colleague's correction): the page reads it again, what was typed stays, and the question appears.
  // So too when the machine got another type meanwhile: the page then shows its fields.
  if (answer.error === reasons.strength_unchecked || answer.error === reasons.settings) revalidatePath(PATH, "page");
  return answer;
}
export async function deviceCountsAction(p: PaperState, f: FormData): Promise<PaperState> {
  const execution = str(f, "execution");
  if (!UUID.test(execution)) return stay(p, "Tindakan tidak ditemukan. Muat ulang halaman.");
  const r = countsOf(f);
  if ("error" in r) return stay(p, r.error);
  const answer = await runPaper(p, f, "Jumlah dicatat.", { path: PATH, reasons }, (db, key) => recordDeviceCounts(db, key, execution, r.counts));
  if (answer.error === TYPE_CHANGED) revalidatePath(PATH, "page"); // that area leaves the sheet, so the others can be saved
  return answer;
}
