// Kasir copy (UX-12; T-072): tenders, states, refusals in Bahasa Indonesia (clinic glossary: Tagihan, Struk, Bayar;
// never store words); money in integer rupiah.
import type { StatusTone } from "../../../components/ui/status-badge";
import type { TenderMethod } from "../../../modules/cashier/kasir/kasir";
import type { TaxCategory } from "../../../modules/tax/policy";

export const READERS = new Set(["owner", "manager", "fo_cashier", "finance", "auditor"]);
export const PAYERS = new Set(["owner", "manager", "fo_cashier", "finance"]);
export const VOIDERS = new Set(["fo_cashier", "manager", "finance"]);
// E1-05: who may release an addition before payment (addition_release); E1-10: who refunds a DP for a clinic cause (deposit_refund_clinic);
// E1-04: who sends the WhatsApp bill (outbound_bill).
export const RELEASERS = new Set(["fo_cashier", "manager"]);
// HYG-AUDIT-22 review M1 (revisable, DEC-146): a clinic-caused DP refund is the owner's or a branch manager's (deposit_refund_clinic, 0159).
export const DP_REFUNDERS = new Set(["owner", "manager"]);
export const BILL_SENDERS = new Set(["owner", "manager", "fo_cashier"]);
// Jual Cepat is the front office's (19:112); owner, finance and manager reach it by the Kasir segments. The guard is wider than
// the menu: the EXTRA_ROLES entry in tests/ui/nav-sweep.spec.ts is pending (HYG-AUDIT-1 E1-06).
export const COUNTER = new Set(["owner", "manager", "fo_cashier", "finance"]);

// The one rupiah formatter of the money pages (BRIEF-PAGES item 6, UI-6): "Rp13.245.000", "−Rp5.000" (U+2212), "—" when unknown.
// lazy: lane-local until src/lib/money.ts exists (outside this lane); then re-export from there.
const nf = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
export const rp = (n: number | null | undefined) => (n == null ? "—" : `${Number(n) < 0 ? "−" : ""}Rp${nf.format(Math.abs(Number(n)))}`);
// A prefilled amount field shows the thousand dots the rupiah lock accepts ("600.000"); the actions strip them.
export const thousands = (n: number) => nf.format(n);
// House format "1 Des 2026, 13.15 WIB"; a date alone "1 Des 2026" (Asia/Jakarta, the branch zone of every tenant today).
const dt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const d = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" });
const t = new Intl.DateTimeFormat("id-ID", { timeStyle: "short", timeZone: "Asia/Jakarta" });
export const when = (iso: string) => `${dt.format(new Date(iso))} WIB`;
export const day = (iso: string) => d.format(new Date(iso));
export const time = (iso: string) => `${t.format(new Date(iso))} WIB`;

export const TENDER: Record<TenderMethod, string> = { cash: "Tunai", qris: "QRIS", qris_manual: "QRIS Manual", edc: "EDC", transfer: "Transfer", va: "VA", payment_link: "Link", balance: "Saldo" };
export const TENDER_BLOCKED: Record<string, { reason: string; unblock: string }> = {
  payment_port: { reason: "Belum tersedia — menunggu pembayaran online diaktifkan", unblock: "Owner dapat mengaktifkannya di Integrasi › Pembayaran" },
  balance: { reason: "Pasien ini belum punya saldo", unblock: "Gunakan Tunai, EDC, atau Transfer" },
  method_disabled: { reason: "Metode ini dimatikan", unblock: "Owner dapat menyalakannya di Pengaturan › Uang & Kasir" },
};
export const TAX_BADGE: Record<TaxCategory, string> = { taxable_service: "Kena PPN", taxable_goods: "Kena PPN", exempt_medical: "Bebas PPN", non_object: "Bukan objek PPN" };
export const STATE: Record<"draft" | "issued" | "void", { label: string; tone: StatusTone }> = {
  draft: { label: "Draf", tone: "neutral" }, issued: { label: "Diterbitkan", tone: "warning" }, void: { label: "Dibatalkan", tone: "locked" },
};
export const payState = (total: number, outstanding: number, state: string): { label: string; tone: StatusTone } =>
  state === "void" ? STATE.void : outstanding === 0 ? { label: "Lunas", tone: "success" } : outstanding < total ? { label: "Sebagian", tone: "warning" } : { label: "Belum dibayar", tone: "warning" };
// The order of the menu and the catalogue (19:111-113): Kasir (Siap Ditagih), Jual Cepat, Tagihan Terbuka.
export const SEGMENTS = (active: "kasir" | "terbuka" | "jual-cepat", role: string, q = "") => [
  { label: "Siap Ditagih", href: `/kasir${q}`, active: active === "kasir" },
  ...(COUNTER.has(role) ? [{ label: "Jual Cepat", href: `/kasir/jual-cepat${q}`, active: active === "jual-cepat" }] : []),
  { label: "Tagihan Terbuka", href: `/kasir/terbuka${q}`, active: active === "terbuka" },
];
export const patientLabel = (p: { name: string | null; mrn: string } | null) => (p ? `${p.name ?? "Pasien"} · ${p.mrn}` : "Penjualan langsung");
export const FLAG: Record<string, string> = {
  paid_after_expiry: "dibayar setelah kedaluwarsa", paid_after_failed: "dibayar setelah gagal atau dibatalkan", paid_after_cash: "dibayar setelah lunas tunai",
  amount_mismatch: "jumlah tidak sama",
};

