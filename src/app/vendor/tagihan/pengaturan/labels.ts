// Konsol Vendor › Tagihan Server › Pajak & Rekening (0331; DECIDED-q-vendor V2–V5): the six values every server bill uses, in words, with the
// proposal each form opens with. The proposal is what the regulation says as read on 24 December 2026; the person named in the form answers for it.
import type { BillingDecision, BillingSettings, DecisionKind } from "../../../../modules/vendor/billing/console";
import { day } from "../labels";

export const SETTINGS_HREF = "/vendor/tagihan/pengaturan";
export const KINDS: readonly DecisionKind[] = ["tax_status", "tax_treatment", "income_tax", "bank_account", "settlement_rule", "fee_bearer"];
export const TAX_KINDS: ReadonlySet<DecisionKind> = new Set(["tax_status", "tax_treatment", "income_tax"]);
export const KIND: Record<DecisionKind, { title: string; held: string }> = {
  tax_status: { title: "Status PKP KlinikMu", held: "Tagihan baru belum bisa terbit." },
  tax_treatment: { title: "Cara menghitung PPN", held: "Tagihan baru belum bisa terbit." },
  income_tax: { title: "PPh 23 yang dipotong klinik", held: "Klinik belum bisa memilih potong PPh 23." },
  bank_account: { title: "Rekening untuk transfer", held: "Klinik membaca Hubungi KlinikMu di tempat nomor rekening." },
  settlement_rule: { title: "Status lunas dari AutoLaris", held: "Pembayaran yang tampak lunas harus ditinjau dulu, tidak otomatis lunas." },
  fee_bearer: { title: "Pembayaran lewat QRIS dan VA", held: "Klinik belum bisa membayar lewat QRIS atau VA. Transfer bank tetap bisa." },
};
export const MEANING: Record<string, string> = { settled: "Lunas", expired: "Kedaluwarsa", failed: "Gagal" };
export const RATE: Record<string, string> = { "200": "2%", "50": "0,5% (Surat Keterangan PPh final)", "0": "0% (Surat Keterangan Bebas)" };
// "0851 2345 6789": the number read back in groups of four.
export const accountNumber = (n: string) => n.replace(/(\d{4})(?=\d)/g, "$1 ");

// One decision in words: the change that is approved or refused, and the row of the history.
export function said(kind: DecisionKind, p: Record<string, unknown>): string {
  if (kind === "tax_status") return p.is_pkp ? `PKP sejak ${day(String(p.from))}` : "Bukan PKP: tagihan tanpa PPN";
  if (kind === "tax_treatment") return "PPN 12% dari 11/12 biaya, dibulatkan ke rupiah terdekat";
  if (kind === "income_tax") return `${RATE[String(p.rate_bp)] ?? "Tarif lain"}${p.valid_until ? `, berlaku sampai ${day(String(p.valid_until))}` : " dari biaya tanpa PPN"}`;
  if (kind === "bank_account") return `${String(p.bank)} ${accountNumber(String(p.number))} atas nama ${String(p.holder)}`;
  if (kind === "settlement_rule" && p.meaning === "none") return `Status ${String(p.status)} tidak dipakai lagi`;
  if (kind === "settlement_rule") return `Status ${String(p.status)} berarti ${(MEANING[String(p.meaning)] ?? "lain").toLowerCase()}`;
  return p.bearer === "vendor" ? "Dibuka: biaya QRIS dan VA ditanggung KlinikMu" : "Ditutup";
}

// The value in force now, null when none is.
export function inForce(kind: DecisionKind, c: BillingSettings["current"]): string | null {
  switch (kind) {
    case "tax_status": return c.tax_status && said(kind, c.tax_status);
    case "tax_treatment": return c.tax_treatment && said(kind, {});
    case "income_tax": return c.income_tax_bp === null ? null : `${RATE[String(c.income_tax_bp)] ?? "Tarif lain"} dari biaya tanpa PPN`;
    case "bank_account": return c.bank_account && said(kind, c.bank_account);
    case "settlement_rule": return c.settlement_rules.some((r) => r.meaning === "settled") ? c.settlement_rules.map((r) => said(kind, r)).join("; ") : null;
    case "fee_bearer": return c.fee_bearer && said(kind, { bearer: c.fee_bearer });
  }
}
export const DECISION_STATE: Record<BillingDecision["state"], { label: string; tone: "warning" | "success" | "danger" | "neutral" }> = {
  pending: { label: "Menunggu persetujuan", tone: "warning" }, approved: { label: "Disetujui", tone: "success" }, rejected: { label: "Ditolak", tone: "danger" },
  cancelled: { label: "Dibatalkan", tone: "neutral" },
};

// UU PPN / PMK 164/2023 Pasal 17(1), (3) and 18(1): above this turnover in a book year the vendor registers as PKP by the end of that year.
export const PKP_LIMIT = 4_800_000_000;
export const nearPkpLimit = (billed: number, isPkp: boolean | null) => isPkp !== true && billed >= PKP_LIMIT * 0.8;
