"use server";
// Syarat DP (P08, 0277, 0332): the owner switches a DP text on, or off again, with the name of the responsible person and a date. The database checks role,
// date, text version, amount and (for the variant with a forfeit) the adviser and the warning; DP itself is switched on in SET-10, never here.
import { type LegalAnswer, recordDepositLegal } from "../../../../modules/cashier/deposits/terms";
import { CLINIC_CLOSED } from "../../../../lib/refusal-text";
import { rupiahOf } from "../../../../modules/settings/spec";
import { DATE, type PaperState, runPaper, stay, str } from "../../pelimpahan/run";

const REASONS: Record<string, string> = {
  approved_on: "Tanggal tidak boleh di masa depan.", approval: "Periksa kembali isian. Nama dan nomor surat minimal 3 huruf.",
  forfeit_adviser: "Isi nama penasihat hukum dan centang peringatannya.",
  terms_changed: "Teks syarat sudah berubah sejak halaman ini dibuka. Muat ulang, lalu baca lagi.", not_approved: "Belum ada teks yang aktif.",
  ERR_FORBIDDEN: "Hanya Owner yang dapat mengaktifkan teks ini.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
};
export async function legalAction(p: PaperState, f: FormData): Promise<PaperState> {
  const kind = str(f, "kind"), approvedOn = str(f, "approved_on"), responsible = str(f, "responsible");
  if (responsible.length < 3 || responsible.length > 120) return stay(p, "Tulis nama penanggung jawab, minimal 3 huruf.");
  if (!DATE.test(approvedOn)) return stay(p, "Pilih tanggal.");
  let answer: LegalAnswer;
  if (kind === "withdrawn") answer = { kind, approvedOn, responsible };
  else {
    const max = rupiahOf(str(f, "max_amount")), forfeits = str(f, "forfeits");
    if (forfeits !== "1" && forfeits !== "0") return stay(p, "Pilih teks yang diaktifkan.");
    if (!(max >= 1 && max < 1e12)) return stay(p, "Isi DP tertinggi, dalam rupiah.");
    const base = { kind: "approved" as const, approvedOn, responsible, termsVersion: Number(str(f, "version")), maxAmount: max };
    if (forfeits === "0") answer = { ...base, forfeits: false };
    else {
      const lawyer = str(f, "lawyer"), reference = str(f, "reference");
      if (lawyer.length < 3 || lawyer.length > 120) return stay(p, "Tulis nama penasihat hukum, minimal 3 huruf.");
      if (reference && (reference.length < 3 || reference.length > 120)) return stay(p, "Nomor surat minimal 3 huruf atau angka, atau kosongkan.");
      if (str(f, "warned") !== "ya") return stay(p, "Baca peringatannya, lalu centang.");
      answer = { ...base, forfeits: true, lawyer, warned: true, ...(reference ? { reference } : {}) };
    }
  }
  return runPaper(p, f, kind === "withdrawn" ? "Teks dinonaktifkan. DP untuk pasien sungguhan tertutup lagi." : "Teks aktif. DP dinyalakan di Uang & Kasir.",
    { path: "/pengaturan/syarat-dp", reasons: REASONS }, (db, key) => recordDepositLegal(db, key, answer));
}
