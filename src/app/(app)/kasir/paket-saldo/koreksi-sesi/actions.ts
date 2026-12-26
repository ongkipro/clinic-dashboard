"use server";
// Sesi Salah Tercatat (P18; RULEBOOK no. 37): ask, answer, decide. Three people; the database checks each of them.
import { answerReversal, decideReversal, requestReversal, type Unopened } from "../../../../../modules/packages/reversal";
import { rp } from "../../labels";
import type { PaketState } from "../actions";
import { UUID } from "../data";
import { runPaket, stay, str } from "../run";

const WHY = "Tulis alasan (3 sampai 500 huruf).";
const LOST = "Data tidak ditemukan. Muat ulang halaman.";
const REASON: Record<string, string> = {
  reason: WHY,
  not_counted: "Sesi ini tidak lagi tercatat terpakai. Muat ulang halaman.",
  taxed: "Sesi ini kena PPN, jadi belum dapat dikoreksi di sini. Hubungi bagian keuangan.",
  merge_settled: "Nilai sesi ini sudah dihitung saat data pasien dipisahkan, jadi tidak dikoreksi lagi di sini.",
  difference: "Sesi ini hasil tukar dengan selisih yang sudah ditagih, jadi belum dapat dikoreksi di sini. Hubungi bagian keuangan.",
  reversal_open: "Sesi ini sudah punya permintaan koreksi.",
  reversal_answered: "Permintaan ini sudah dijawab. Muat ulang halaman.",
  reversal_unanswered: "Permintaan ini belum dijawab oleh yang mengerjakan.",
  reversal_decided: "Permintaan ini sudah selesai. Muat ulang halaman.",
  unopened: "Jumlah bahan belum dibuka harus angka bulat dan tidak melebihi yang dipakai.",
};

export async function requestReversalAction(p: PaketState, f: FormData): Promise<PaketState> {
  const session = str(f, "session"); const reason = str(f, "reason");
  if (!UUID.test(session)) return stay(p, LOST);
  if (reason.length < 3) return stay(p, WHY);
  return runPaket(p, f, REASON, (db, key) => requestReversal(db, key, session, reason), () => "Permintaan terkirim. Menunggu jawaban dari yang mengerjakan.");
}

export async function answerReversalAction(p: PaketState, f: FormData): Promise<PaketState> {
  const id = str(f, "reversal"); const reason = str(f, "reason"); const answer = str(f, "answer");
  if (!UUID.test(id)) return stay(p, LOST);
  if (answer !== "yes" && answer !== "no") return stay(p, "Pilih jawaban.");
  if (reason.length < 3) return stay(p, WHY);
  const unopened: Unopened[] = [];
  if (answer === "yes") {
    for (const [k, v] of f.entries()) {
      if (!k.startsWith("un:") || typeof v !== "string" || !v.trim() || /^0+$/.test(v.trim())) continue;
      if (!/^\d{1,9}$/.test(v.trim())) return stay(p, REASON.unopened);
      unopened.push({ lineId: k.slice(3), quantity: Number(v) });
    }
  }
  return runPaket(p, f, REASON, (db, key) => answerReversal(db, key, id, answer === "yes", reason, unopened),
    (r) => (r === "confirmed" ? "Jawaban tersimpan. Menunggu keputusan Owner." : "Jawaban tersimpan. Sesi tetap tercatat terpakai."));
}

export async function decideReversalAction(p: PaketState, f: FormData): Promise<PaketState> {
  const id = str(f, "reversal"); const reason = str(f, "reason"); const decision = str(f, "decision");
  if (!UUID.test(id) || (decision !== "approve" && decision !== "reject")) return stay(p, LOST);
  if (decision === "reject" && reason.length < 3) return stay(p, WHY);
  return runPaket(p, f, REASON, (db, key) => decideReversal(db, key, id, decision === "approve", reason || null),
    (r) => (r.state === "rejected" ? "Koreksi ditolak. Sesi tetap tercatat terpakai."
      : r.to === "balance" ? `Sesi dikoreksi. ${rp(r.amount)} masuk saldo pasien.` : "Sesi dikoreksi. Satu sesi pengganti kembali ke paket."));
}
