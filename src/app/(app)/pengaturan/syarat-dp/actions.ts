"use server";
// Syarat DP (P08, 0277): the owner writes down what the lawyer answered. The database checks role, date, text version and amount; DP itself is switched
// on in SET-10, never here.
import { type LegalAnswer, recordDepositLegal } from "../../../../modules/cashier/deposits/terms";
import { DATE, type PaperState, runPaper, stay, str } from "../../pelimpahan/run";

const REASONS: Record<string, string> = {
  approved_on: "Tanggal jawaban tidak boleh di masa depan.", approval: "Periksa kembali isian: nama advokat dan nomor surat minimal 3 huruf.",
  terms_changed: "Teks syarat sudah berubah sejak halaman ini dibuka. Muat ulang, lalu baca lagi.", not_approved: "Belum ada persetujuan yang bisa ditarik.",
  ERR_FORBIDDEN: "Hanya Owner yang dapat mencatat persetujuan ini.",
};
export async function legalAction(p: PaperState, f: FormData): Promise<PaperState> {
  const kind = str(f, "kind"), approvedOn = str(f, "approved_on"), lawyer = str(f, "lawyer"), reference = str(f, "reference");
  if (!DATE.test(approvedOn)) return stay(p, "Pilih tanggal jawaban advokat.");
  if (lawyer.length < 3 || lawyer.length > 120) return stay(p, "Tulis nama advokat, minimal 3 huruf.");
  if (reference && (reference.length < 3 || reference.length > 120)) return stay(p, "Nomor surat minimal 3 huruf atau angka, atau kosongkan.");
  const base = { approvedOn, lawyer, ...(reference ? { reference } : {}) };
  let answer: LegalAnswer;
  if (kind === "withdrawn") answer = { kind, ...base };
  else {
    const forfeits = str(f, "forfeits"), max = str(f, "max_amount").replace(/\./g, ""), version = Number(str(f, "version"));
    if (forfeits !== "1" && forfeits !== "0") return stay(p, "Pilih teks yang disetujui.");
    if (!/^[1-9]\d{0,11}$/.test(max)) return stay(p, "Isi DP tertinggi yang disetujui, dalam rupiah.");
    answer = { kind: "approved", ...base, termsVersion: version, forfeits: forfeits === "1", maxAmount: Number(max) };
  }
  return runPaper(p, f, kind === "withdrawn" ? "Penarikan dicatat. DP untuk pasien sungguhan tertutup lagi." : "Persetujuan dicatat. DP diaktifkan di Uang & Kasir.",
    { path: "/pengaturan/syarat-dp", reasons: REASONS }, (db, key) => recordDepositLegal(db, key, answer));
}
