"use server";
// Saves the points and doses really given (treatment_points_save). Before the note is signed: whoever performed, assisted or finished; after it: the
// performer, with a reason and the code of the authenticator. The database decides authority.
import { savePoints } from "../../../modules/treatment/points";
import { type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";
import { pointRows } from "../pemeriksaan/point-rows";
import { NOTE_REASONS as reasons } from "./record-copy";
import { roomProof } from "./step-up";

export async function pointsAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [execution, seen, reason] = ["execution", "seen", "reason"].map((k) => str(f, k));
  if (!UUID.test(execution) || !/^\d{1,6}$/.test(seen)) return stay(p, "Tindakan tidak ditemukan. Muat ulang halaman.");
  const r = pointRows(str(f, "points"));
  if ("error" in r) return stay(p, r.error);
  const points = r.points.map(({ item, ...x }) => ({ ...x, ...(item ? { item_id: item } : {}) }));
  if (points.length === 0 && seen === "0") return stay(p, reasons.points);
  if (str(f, "confirm") !== "on") return stay(p, "Centang bahwa titik dan dosis ini sesuai dengan yang dikerjakan.");
  const o = { path: "/ruang/[visitId]", reasons };
  if (str(f, "sign") !== "on") return runPaper(p, f, "Titik dan dosis disimpan.", o, (db, key) => savePoints(db, key, execution, points, Number(seen)));
  if (reason.length < 3 || reason.length > 500) return stay(p, reasons.reason);
  const proof = () => roomProof(str(f, "totp_code"), true);
  return runPaper(p, f, "Koreksi titik ditandatangani.", { ...o, proof }, (db, key, _b, proof) => savePoints(db, key, execution, points, Number(seen), { reason, stepUp: proof }));
}
