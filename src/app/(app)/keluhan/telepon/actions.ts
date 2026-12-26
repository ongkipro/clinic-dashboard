"use server";
// What came of a follow-up call (rulebook 139, 0258). The database decides what the result means: a complaint at the most urgent level, one more day, the
// doctor, or closed.
import { QUESTIONS } from "../../../../modules/treatment/call-questions";
import { decideCall, recordCall } from "../../../../modules/treatment/calls";
import { DATE, type PaperState, runPaper, stay, str, UUID } from "../../pelimpahan/run";

const reasons: Record<string, string> = {
  call_closed: "Telepon ini sudah selesai dicatat. Muat ulang halaman.",
  not_due: "Telepon ini belum waktunya. Lihat tanggalnya di atas.",
  waits_for_doctor: "Dokter memutuskan dulu apakah pasien ditelepon lagi.",
  call_first: "Telepon pasien dua kali dulu sebelum mengirim pesan.",
  missed_noted: "Panggilan ini baru saja dicatat tidak terhubung. Muat ulang halaman untuk melihat jumlahnya.",
  message_sent: "Pesan sudah ditandai terkirim.",
  decided: "Keputusan sudah dicatat. Muat ulang halaman.",
  answers: "Jawab semua pertanyaan.",
  on: "Pilih tanggal dari hari ini sampai 14 hari ke depan.",
};
const o = { path: "/keluhan/telepon/[id]", reasons };
const lost = "Telepon tidak ditemukan. Muat ulang halaman.";

export async function answerAction(p: PaperState, f: FormData): Promise<PaperState> {
  const id = str(f, "call"), note = str(f, "note");
  if (!UUID.test(id)) return stay(p, lost);
  const answers: Record<string, boolean> = {};
  for (const q of QUESTIONS) {
    const v = str(f, `q_${q.code}`);
    if (v !== "ya" && v !== "tidak") return stay(p, reasons.answers);
    answers[q.code] = v === "ya";
  }
  if (note && (note.length < 3 || note.length > 500)) return stay(p, "Catatan 3 sampai 500 huruf.");
  const some = Object.values(answers).some(Boolean);
  return runPaper(p, f, some ? "Jawaban disimpan dan keluhan diteruskan ke dokter." : "Jawaban disimpan. Tidak ada keluhan.", o, (db, key) => recordCall(db, key, id, { result: "reached", answers, ...(note ? { note } : {}) }));
}
export async function missedAction(p: PaperState, f: FormData): Promise<PaperState> {
  const id = str(f, "call"), seen = str(f, "seen");
  return UUID.test(id) && /^\d{1,4}$/.test(seen) ? runPaper(p, f, "Dicatat tidak terhubung.", o, (db, key) => recordCall(db, key, id, { result: "missed", seen: Number(seen) })) : stay(p, lost);
}
export async function sentAction(p: PaperState, f: FormData): Promise<PaperState> {
  const id = str(f, "call");
  return UUID.test(id) ? runPaper(p, f, "Pesan ditandai sudah dikirim.", o, (db, key) => recordCall(db, key, id, { result: "message_sent" })) : stay(p, lost);
}
export async function decideAction(p: PaperState, f: FormData): Promise<PaperState> {
  const id = str(f, "call"), what = str(f, "decision"), on = str(f, "on"), note = str(f, "note");
  if (!UUID.test(id)) return stay(p, lost);
  if (what !== "call_again" && what !== "stopped") return stay(p, "Pilih keputusan.");
  if (what === "call_again" && !DATE.test(on)) return stay(p, reasons.on);
  if ((what === "stopped" || note) && (note.length < 3 || note.length > 500)) return stay(p, "Tulis alasannya (3 sampai 500 huruf).");
  return runPaper(p, f, what === "stopped" ? "Telepon dihentikan." : "Pasien akan ditelepon lagi.", o, (db, key) =>
    decideCall(db, key, id, what === "stopped" ? { decision: "stopped", note } : { decision: "call_again", on, ...(note ? { note } : {}) }));
}
