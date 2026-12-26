"use server";
// Catat Alat dan Setelan (0231, 0487; CLINICAL-22, C12): one line per area, in fields where the device type has them; a correction is a new line.
import { recordDeviceLine, recordDeviceLines } from "../../../modules/safety/delegation";
import { type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";
import { areasOf } from "./device-areas";

const reasons = {
  area: "Tulis area yang dikerjakan, 2 sampai 120 huruf.", settings: "Periksa setelan alat. Isi paling sedikit satu angka.", areas: "Isi paling sedikit satu area.",
  copied_unconfirmed: "Centang \"Ini yang dipakai hari ini\" di setiap area yang disalin dari sesi lalu.",
  device_line_late: "Setelan hanya dapat dicatat sampai 7 hari setelah tindakan dimulai.", device_line_corrected: "Catatan ini sudah dikoreksi. Muat ulang halaman.",
};
export async function deviceLineAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [execution, deviceId, corrects] = ["execution", "device", "corrects"].map((k) => str(f, k));
  if (!UUID.test(execution)) return stay(p, "Tindakan tidak ditemukan. Muat ulang halaman.");
  if (!UUID.test(deviceId)) return stay(p, "Pilih alat yang dipakai.");
  const r = areasOf(str(f, "type"), str(f, "areas"));
  if ("error" in r) return stay(p, r.error);
  const o = { path: "/ruang/[visitId]", reasons };
  if (corrects) return runPaper(p, f, "Koreksi setelan dicatat.", o, (db, key) => recordDeviceLine(db, key, execution, { deviceId, ...r.areas[0], corrects }));
  return runPaper(p, f, r.areas.length > 1 ? `Alat dan setelan ${r.areas.length} area dicatat.` : "Alat dan setelan dicatat.", o, (db, key) => recordDeviceLines(db, key, execution, deviceId, r.areas));
}
