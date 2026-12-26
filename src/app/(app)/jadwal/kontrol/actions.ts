"use server";
// Permintaan Kontrol: the appointment is made, or the patient does not want one. A request is closed once (0238 control_request_close).
import { closeControl } from "../../../../modules/treatment/record";
import { type PaperState, runPaper, stay, str, UUID } from "../../pelimpahan/run";
import { NOTE_REASONS as reasons } from "../../ruang/record-copy";

export async function closeControlAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [id, outcome] = [str(f, "request"), str(f, "outcome")];
  if (!UUID.test(id)) return stay(p, "Permintaan tidak ditemukan. Muat ulang halaman.");
  if (outcome !== "booked" && outcome !== "dropped") return stay(p, "Pilih hasilnya.");
  return runPaper(p, f, outcome === "booked" ? "Ditandai sudah dibuatkan janji." : "Permintaan ditutup.", { path: "/jadwal/kontrol", reasons }, (db, key) => closeControl(db, key, id, outcome));
}
