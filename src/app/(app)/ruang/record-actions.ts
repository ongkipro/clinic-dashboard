"use server";
// The record of a treatment (GAPS N04, 0238): the note and its signature, the room and person of a waiting patient, the request for a control visit.
// The database decides authority; a signature takes the code of the authenticator, checked before the transaction and verified inside it.
import { askControl, closeControl, keepNote, setVisitRoom, signNote } from "../../../modules/treatment/record";
import { DATE, type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";
import { roomProof } from "./step-up";
import { NOTE_REASONS as reasons, STEP_UP } from "./record-copy";

const path = "/ruang/[visitId]";
export async function noteAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [execution, body, kind, version, reason, seen] = ["execution", "body", "kind", "version", "reason", "seen"].map((k) => str(f, k));
  if (!UUID.test(execution)) return stay(p, "Tindakan tidak ditemukan. Muat ulang halaman.");
  if (body.length < 3 || body.length > 4000) return stay(p, reasons.body);
  if (str(f, "sign") !== "on") return runPaper(p, f, "Catatan disimpan, belum ditandatangani.", { path, reasons }, (db, key) => keepNote(db, key, execution, body, seen));
  const change = kind === "correction" || kind === "addendum" ? { kind, version: Number(version), reason } as const : undefined;
  if (change && (reason.length < 3 || reason.length > 500)) return stay(p, reasons.reason);
  const proof = await roomProof(str(f, "totp_code"), true);
  if (!proof) return stay(p, STEP_UP);
  return runPaper(p, f, change ? (change.kind === "correction" ? "Koreksi ditandatangani." : "Adendum ditandatangani.") : "Catatan ditandatangani dan terkunci.", { path, reasons },
    (db, key) => signNote(db, key, execution, body, proof, change, seen, Number(str(f, "points")) || undefined));
}

export async function visitRoomAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [visit, room, staff] = ["visit", "room", "staff"].map((k) => str(f, k));
  if (!UUID.test(visit)) return stay(p, "Kunjungan tidak ditemukan. Muat ulang halaman.");
  return runPaper(p, f, "Ruang dan petugas disimpan.", { path, reasons }, (db, key) => setVisitRoom(db, key, visit, UUID.test(room) ? room : null, UUID.test(staff) ? staff : null));
}

export async function controlAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [execution, day] = [str(f, "execution"), str(f, "wanted_on")];
  if (!UUID.test(execution)) return stay(p, "Tindakan tidak ditemukan. Muat ulang halaman.");
  if (!DATE.test(day)) return stay(p, reasons.wanted_on);
  return runPaper(p, f, "Permintaan kontrol dikirim ke resepsionis.", { path, reasons }, (db, key) => askControl(db, key, execution, day));
}
export async function controlWithdrawAction(p: PaperState, f: FormData): Promise<PaperState> {
  const id = str(f, "request");
  if (!UUID.test(id)) return stay(p, "Permintaan tidak ditemukan. Muat ulang halaman.");
  return runPaper(p, f, "Permintaan kontrol dibatalkan.", { path, reasons }, (db, key) => closeControl(db, key, id, "dropped"));
}
