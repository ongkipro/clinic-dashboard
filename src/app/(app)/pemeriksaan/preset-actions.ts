"use server";
// Paket Resep on the examination sheet (CW-9): fill the own draft from a package or from the last prescription, keep an own prescription as a package, share it
// or take it away. The database decides authority; signing stays with StepUpSign.
import { changePreset, type FillSource, filledText, fillPrescription, savePreset } from "../../../modules/pharmacy/presets";
import { type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";

const o = {
  path: "/pemeriksaan/[visitId]",
  reasons: {
    preset_name: "Nama paket 3 sampai 80 huruf.", preset_name_taken: "Anda sudah punya paket dengan nama ini. Pakai nama lain.", preset_empty: "Resep ini belum berisi obat.",
  },
};
export async function fillAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [rx, source] = [str(f, "rx"), str(f, "source")];
  const m = /^(preset|last):(.+)$/.exec(source);
  if (!UUID.test(rx)) return stay(p, "Resep tidak ditemukan. Muat ulang halaman.");
  if (!m || !UUID.test(m[2])) return stay(p, "Pilih paket atau resep lalu.");
  let text = "";
  const r = await runPaper(p, f, "", o, async (db, key) => { text = filledText(await fillPrescription(db, key, rx, { [m[1]]: m[2] } as FillSource)); });
  return r.error ? r : { ...r, ok: text };
}
export async function presetSaveAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [rx, name] = [str(f, "rx"), str(f, "name")];
  if (!UUID.test(rx)) return stay(p, "Resep tidak ditemukan. Muat ulang halaman.");
  if (name.length < 3 || name.length > 80) return stay(p, o.reasons.preset_name);
  return runPaper(p, f, "Paket resep disimpan.", o, (db, key) => savePreset(db, key, rx, name, str(f, "shared") === "1"));
}
export async function presetChangeAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [preset, what] = [str(f, "preset"), str(f, "what")];
  if (!UUID.test(preset) || (what !== "share" && what !== "unshare" && what !== "remove")) return stay(p, "Paket tidak ditemukan. Muat ulang halaman.");
  return runPaper(p, f, what === "remove" ? "Paket dihapus." : what === "share" ? "Paket bisa dipakai dokter lain di klinik ini." : "Paket hanya untuk Anda.", o, (db, key) => changePreset(db, key, preset, what));
}
