"use server";
// Catat Alat dan Setelan (0231; CLINICAL-22): one line per device used in a treatment; a correction is a new line.
import { recordDeviceLine } from "../../../modules/safety/delegation";
import { type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";

const reasons = {
  area: "Tulis area yang dikerjakan, 2 sampai 120 huruf.", settings: "Tulis setelan alat, 2 sampai 300 huruf.",
  device_line_late: "Setelan hanya dapat dicatat sampai 7 hari setelah tindakan dimulai.", device_line_corrected: "Catatan ini sudah dikoreksi. Muat ulang halaman.",
};
export async function deviceLineAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [execution, deviceId, area, settings, corrects] = ["execution", "device", "area", "settings", "corrects"].map((k) => str(f, k));
  if (!UUID.test(execution)) return stay(p, "Tindakan tidak ditemukan. Muat ulang halaman.");
  if (!UUID.test(deviceId)) return stay(p, "Pilih alat yang dipakai.");
  if (area.length < 2) return stay(p, reasons.area);
  if (settings.length < 2) return stay(p, reasons.settings);
  return runPaper(p, f, "Alat dan setelan dicatat.", { path: "/ruang/[visitId]", reasons }, (db, key) => recordDeviceLine(db, key, execution, { deviceId, area, settings, corrects: UUID.test(corrects) ? corrects : undefined }));
}
