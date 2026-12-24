"use server";
// Saves the points and doses really given (treatment_points_save). Before the note is signed: whoever performed, assisted or finished; after it: the
// performer, with a reason and the code of the authenticator. The database decides authority.
import { type PointInput, savePoints } from "../../../modules/treatment/points";
import { type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";
import { DOSE_HINT, doseOf, MAP_LABEL, UNIT_LABEL } from "../pemeriksaan/labels";
import { NOTE_REASONS as reasons, STEP_UP } from "./record-copy";
import { roomProof } from "./step-up";

function rowsOf(text: string): { points: PointInput[] } | { error: string } {
  let rows: unknown;
  try { rows = JSON.parse(text); } catch { rows = null; }
  if (!Array.isArray(rows)) return { error: "Muat ulang halaman, lalu coba lagi." };
  if (rows.length > 200) return { error: "Paling banyak 200 titik." };
  const points: PointInput[] = [];
  for (const [i, row] of rows.entries()) {
    const r = (row ?? {}) as Record<string, unknown>;
    const s = (k: string) => (typeof r[k] === "string" ? (r[k] as string).trim() : "");
    const at = (k: string) => (Number.isInteger(r[k]) && (r[k] as number) >= 0 && (r[k] as number) <= 1000 ? (r[k] as number) : null);
    const [x, y, dose] = [at("x"), at("y"), doseOf(s("dose"))];
    if (x === null || y === null || !(s("template") in MAP_LABEL)) return { error: `Titik ${i + 1}: periksa posisinya di gambar.` };
    if (!s("label") || s("label").length > 120) return { error: `Titik ${i + 1}: tulis keterangannya.` };
    if (dose === null || !(s("unit") in UNIT_LABEL)) return { error: `Titik ${i + 1}: isi dosis dengan angka, ${DOSE_HINT}.` };
    points.push({ template: s("template"), x, y, label: s("label"), dose_micro: dose, dose_unit: s("unit"), ...(UUID.test(s("item")) ? { item_id: s("item") } : {}) });
  }
  return { points };
}

export async function pointsAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [execution, seen, reason] = ["execution", "seen", "reason"].map((k) => str(f, k));
  if (!UUID.test(execution) || !/^\d{1,6}$/.test(seen)) return stay(p, "Tindakan tidak ditemukan. Muat ulang halaman.");
  const r = rowsOf(str(f, "points"));
  if ("error" in r) return stay(p, r.error);
  if (r.points.length === 0 && seen === "0") return stay(p, reasons.points);
  if (str(f, "confirm") !== "on") return stay(p, "Centang bahwa titik dan dosis ini sesuai dengan yang dikerjakan.");
  const o = { path: "/ruang/[visitId]", reasons };
  if (str(f, "sign") !== "on") return runPaper(p, f, "Titik dan dosis disimpan.", o, (db, key) => savePoints(db, key, execution, r.points, Number(seen)));
  if (reason.length < 3 || reason.length > 500) return stay(p, reasons.reason);
  const proof = await roomProof(str(f, "totp_code"), true);
  if (!proof) return stay(p, STEP_UP);
  return runPaper(p, f, "Koreksi titik ditandatangani.", o, (db, key) => savePoints(db, key, execution, r.points, Number(seen), { reason, stepUp: proof }));
}
