"use server";
// The consent sheet's papers (0271): the doctor's "sudah menjelaskan", the written withdrawal, and the start of the branch's consent rules.
import { confirmExplanation, setConsentRule, signWithdrawal } from "../../../modules/clinical/consent/rules";
import { DATE, type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";

const reasons: Record<string, string> = {
  explain_doctor: "Hanya dokter yang mengonfirmasi penjelasan.",
  explain_credential: "STR atau SIP Anda belum tercatat berlaku di cabang ini. Minta dokter lain, atau perbarui izinnya di Staf.",
  plan_changed: "Rencana, harga, atau teksnya berubah. Muat ulang halaman, lalu jelaskan teks yang baru.",
  scope: "Tulis produk dan area untuk tindakan yang diwajibkan, 2 sampai 200 huruf.",
  empty_plan: "Tidak ada tindakan yang perlu dijelaskan dalam rencana ini.",
  visit_closed: "Kunjungan sudah selesai.",
  signature: "Tanda tangan belum terbaca. Minta penanda tangan mengulang.",
  unsigned_reason: "Tulis alasan tidak menandatangani, paling sedikit 3 huruf.",
  already_recorded: "Penarikan tertulis untuk versi ini sudah tersimpan.",
  not_withdrawn: "Persetujuan ini belum ditarik. Tarik dulu dari halaman persetujuan.",
  rule_off: "Penarikan tertulis di aplikasi belum dipakai di cabang ini.",
  already_on: "Aturan ini sedang berlaku. Hentikan dulu bila ingin memulainya dari tanggal lain.",
  from: "Tanggal mulai tidak boleh di masa lalu.",
  responsible_on: "Tanggal dibaca tidak boleh di masa depan.",
  responsible: "Tulis nama Anda sebagai dokter penanggung jawab, minimal 3 huruf.",
  lawyer: "Nama ahli hukum 3 sampai 120 huruf, atau kosongkan.",
  reason: "Tulis alasannya, paling sedikit 3 huruf.",
};

export async function explainAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [visit, plan, hash] = [str(f, "visit"), str(f, "plan"), str(f, "base_hash")];
  if (!UUID.test(visit) || !UUID.test(plan) || !/^[0-9a-f]{64}$/.test(hash)) return stay(p, "Muat ulang halaman, lalu coba lagi.");
  const scopes: Record<string, string> = {};
  for (const k of f.keys()) if (k.startsWith("scope_") && UUID.test(k.slice(6)) && str(f, k)) scopes[k.slice(6)] = str(f, k);
  return runPaper(p, f, "Penjelasan dikonfirmasi.", { path: "/persetujuan-tindakan/[visitId]", reasons }, (db, key) => confirmExplanation(db, key, { visitId: visit, planId: plan, baseHash: hash, scopes }));
}

export async function withdrawalAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [consent, hash, mode, unsigned] = [str(f, "consent"), str(f, "hash"), str(f, "mode"), str(f, "unsigned_reason")];
  if (!UUID.test(consent) || !/^[0-9a-f]{64}$/.test(hash)) return stay(p, "Muat ulang halaman, lalu coba lagi.");
  const sig = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(str(f, "signature"));
  if (mode === "unsigned" ? unsigned.length < 3 : !sig) return stay(p, mode === "unsigned" ? reasons.unsigned_reason : reasons.signature);
  return runPaper(p, f, mode === "unsigned" ? "Catatan tersimpan." : "Penarikan tertulis tersimpan.", { path: "/persetujuan-tindakan/[visitId]", reasons }, (db, key) =>
    signWithdrawal(db, key, { consentId: consent, expectedHash: hash, ...(mode === "unsigned" ? { unsignedReason: unsigned } : { signature: Buffer.from(sig![1], "base64") }) }));
}

export async function ruleAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [rule, mode, from, reason, responsible, responsibleOn, lawyer] = ["rule", "mode", "from", "reason", "responsible", "responsible_on", "lawyer"].map((k) => str(f, k));
  if (rule !== "text" && rule !== "bc_body_photos") return stay(p, "Muat ulang halaman, lalu coba lagi.");
  if (mode !== "on" && mode !== "off") return stay(p, "Pilih aturannya.");
  if (mode === "on" && !DATE.test(from)) return stay(p, "Pilih tanggal mulai berlaku.");
  if (mode === "on" && rule === "text" && responsible.length < 3) return stay(p, reasons.responsible);
  if (mode === "on" && rule === "text" && !DATE.test(responsibleOn)) return stay(p, "Pilih tanggal teksnya dibaca.");
  if (mode === "on" && rule === "text" && f.get("agree") !== "on") return stay(p, "Centang bahwa teks dan daftar layanan sudah dibaca.");
  if (reason.length < 3) return stay(p, reasons.reason);
  return runPaper(p, f, "Aturan disimpan.", { path: "/persetujuan-tindakan/aturan", reasons }, (db, key, branch) => setConsentRule(db, key, branch, { rule, from: mode === "on" ? from : null, reason, responsible, responsibleOn, lawyer }));
}
