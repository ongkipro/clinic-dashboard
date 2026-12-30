"use server";
// The record of a treatment (GAPS N04, 0238): the note and its signature, the room and person of a waiting patient, the request for a control visit.
// The database decides authority; a signature takes the code of the authenticator, checked before the transaction and verified inside it.
import { noteDetails } from "../../../modules/treatment/note-fields";
import { askControl, closeControl, followReaction, keepNote, type Observation, recordObservation, setVisitRoom, signNote } from "../../../modules/treatment/record";
import { DATE, type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";
import { roomProof } from "./step-up";
import { NOTE_REASONS as reasons } from "./record-copy";

const path = "/ruang/[visitId]";
export async function noteAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [execution, body, kind, version, reason, seen] = ["execution", "body", "kind", "version", "reason", "seen"].map((k) => str(f, k));
  if (!UUID.test(execution)) return stay(p, "Tindakan tidak ditemukan. Muat ulang halaman.");
  if (body.length < 3 || body.length > 4000) return stay(p, reasons.body);
  const d = noteDetails(str(f, "category"), str(f, "details"));
  if ("error" in d) return stay(p, d.error);
  if (str(f, "sign") !== "on") return runPaper(p, f, "Catatan disimpan, belum ditandatangani.", { path, reasons }, (db, key) => keepNote(db, key, execution, body, seen, d.details));
  const change = kind === "correction" || kind === "addendum" ? { kind, version: Number(version), reason } as const : undefined;
  if (change && (reason.length < 3 || reason.length > 500)) return stay(p, reasons.reason);
  const proof = () => roomProof(str(f, "totp_code"), true);
  return runPaper(p, f, change ? (change.kind === "correction" ? "Koreksi ditandatangani." : "Adendum ditandatangani.") : "Catatan ditandatangani dan terkunci.", { path, reasons, proof },
    (db, key, _b, proof) => signNote(db, key, execution, body, proof, change, seen, Number(str(f, "points")) || undefined, d.details));
}

export async function visitRoomAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [visit, room, staff] = ["visit", "room", "staff"].map((k) => str(f, k));
  if (!UUID.test(visit)) return stay(p, "Kunjungan tidak ditemukan. Muat ulang halaman.");
  return runPaper(p, f, "Ruang dan petugas disimpan.", { path, reasons }, (db, key) => setVisitRoom(db, key, visit, UUID.test(room) ? room : null, UUID.test(staff) ? staff : null, f.has("seen") ? { seen: str(f, "seen") || null } : {}));
}

export async function controlAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [execution, day] = [str(f, "execution"), str(f, "wanted_on")];
  if (!UUID.test(execution)) return stay(p, "Tindakan tidak ditemukan. Muat ulang halaman.");
  if (!DATE.test(day)) return stay(p, reasons.wanted_on);
  return runPaper(p, f, "Permintaan kontrol dikirim ke front office.", { path, reasons }, (db, key) => askControl(db, key, execution, day));
}
export async function controlWithdrawAction(p: PaperState, f: FormData): Promise<PaperState> {
  const id = str(f, "request");
  if (!UUID.test(id)) return stay(p, "Permintaan tidak ditemukan. Muat ulang halaman.");
  return runPaper(p, f, "Permintaan kontrol dibatalkan.", { path, reasons }, (db, key) => closeControl(db, key, id, "dropped"));
}

// Pantauan (0492): four fields, each optional; a correction is a new row that keeps the time of the first.
export async function observationAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [execution, kind, complaint, corrects] = ["execution", "kind", "complaint", "corrects"].map((k) => str(f, k));
  if (!UUID.test(execution)) return stay(p, "Tindakan tidak ditemukan. Muat ulang halaman.");
  if (!["start", "reading", "end"].includes(kind)) return stay(p, reasons.observation);
  const n: Record<string, number> = {};
  for (const [k, word, lo, hi] of [["systolic", "Tekanan darah atas", 40, 300], ["diastolic", "Tekanan darah bawah", 20, 200], ["pulse", "Nadi", 20, 250], ["drip", "Tetes per menit", 1, 500]] as const) {
    const typed = str(f, k);
    if (!typed) continue;
    if (!/^\d{1,3}$/.test(typed) || Number(typed) < lo || Number(typed) > hi) return stay(p, `${word} ditulis dengan angka ${lo} sampai ${hi}.`);
    n[k] = Number(typed);
  }
  if ((n.systolic === undefined) !== (n.diastolic === undefined)) return stay(p, "Tekanan darah ditulis atas dan bawah.");
  if (n.systolic <= n.diastolic) return stay(p, "Tekanan darah atas harus lebih besar dari yang bawah.");
  return runPaper(p, f, kind === "start" ? "Infus dicatat mulai." : kind === "end" ? "Infus dicatat selesai." : "Pantauan dicatat.", { path, reasons },
    (db, key) => recordObservation(db, key, execution, { kind: kind as Observation["kind"], ...n, complaint, ...(UUID.test(corrects) ? { corrects } : {}) }));
}
export async function reactionAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [execution, what] = [str(f, "execution"), str(f, "what")];
  if (!UUID.test(execution) || (what !== "doctor" && what !== "call")) return stay(p, "Tindakan tidak ditemukan. Muat ulang halaman.");
  return runPaper(p, f, what === "doctor" ? "Dokter diberi tahu." : "Pasien masuk Telepon Pasien besok.", { path, reasons }, (db, key) => followReaction(db, key, execution, what));
}
