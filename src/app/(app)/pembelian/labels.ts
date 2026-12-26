// Pembelian copy (UX-52; T-067): segments, states, reasons in Bahasa Indonesia; money in rupiah.
import type { Role } from "../../../auth/policy";
import { besideTabs, pageTabsFor } from "../../../components/shell/nav";
import type { StatusTone } from "../../../components/ui/status-badge";
import type { Shortage, TransferCase } from "../../../modules/inventory/transfers/transfers";
import type { InvoiceState, PayableBlock, PoApproval, PoDetail, PoState } from "../../../modules/purchasing/payables/payables";
import type { ReceiptBlocker } from "../../../modules/purchasing/rules/rules";
import type { ReturnReason } from "../../../modules/purchasing/suppliers/suppliers";

export const READERS = new Set(["owner", "admin_pusat", "finance", "purchasing", "auditor", "manager", "pharmacist"]);
export type Seg = "pemasok" | "po" | "penerimaan" | "retur" | "transfer" | "utang";
// Segment visibility per role (UX-52; r1 decision 9): finance sees Utang only; the pharmacist PO, Penerimaan, Retur,
// Transfer (no money); manager and auditor everything they may read.
const SEGS: Record<Seg, { label: string; roles: string[] }> = {
  pemasok: { label: "Pemasok", roles: ["owner", "admin_pusat", "purchasing", "auditor", "manager", "pharmacist"] },
  po: { label: "PO", roles: ["owner", "admin_pusat", "purchasing", "auditor", "manager", "pharmacist"] },
  penerimaan: { label: "Penerimaan", roles: ["owner", "admin_pusat", "purchasing", "auditor", "manager", "pharmacist"] },
  retur: { label: "Retur", roles: ["owner", "admin_pusat", "purchasing", "auditor", "manager", "pharmacist"] },
  transfer: { label: "Transfer", roles: ["owner", "admin_pusat", "purchasing", "auditor", "manager", "pharmacist"] },
  utang: { label: "Utang", roles: ["owner", "admin_pusat", "finance", "purchasing", "auditor", "manager"] },
};
export const canSee = (role: string, s: Seg) => SEGS[s].roles.includes(role);
// Who a refused page is for. A form names the roles its command lets in (purchasing_context, 0234), not those of its list; tests/purchasing/pages.test.ts asks the database.
export const FOR = {
  supplier: ["owner", "admin_pusat", "purchasing"], licence: ["owner", "admin_pusat", "purchasing", "pharmacist"],
  order: ["owner", "admin_pusat", "purchasing", "manager"], receive: ["purchasing", "pharmacist"],
  giveBack: ["owner", "admin_pusat", "purchasing", "manager", "pharmacist"], send: ["purchasing", "pharmacist"],
  invoice: ["purchasing", "finance"], pay: ["finance"], account: ["owner", "admin_pusat", "finance", "purchasing", "auditor"], rules: ["owner", "pharmacist", "auditor"],
} satisfies Record<string, Role[]>;
export const rolesFor = (who: Seg | keyof typeof FOR) => (who in FOR ? FOR[who as keyof typeof FOR] : SEGS[who as Seg].roles) as Role[];
// Next to the shared tab bar only PO and Penerimaan are left, the two halves of one menu page (besideTabs).
export const PAGE: Record<Seg, string> = { po: "po", penerimaan: "po", transfer: "transfer", retur: "retur", pemasok: "pemasok", utang: "utang-pemasok" };
export const SEGMENTS = (role: string, active: Seg, q = "") => {
  // a manager's bar has Transfer but not Retur, Pemasok and Utang: those are the choice "Bagian" (frame.siblings), not a second bar that repeats Transfer
  if (PAGE[active] !== "po" && pageTabsFor(role as Role, PAGE[active]).length > 0) return [];
  const tabs = besideTabs(role, PAGE[active], (Object.keys(SEGS) as Seg[]).filter((s) => canSee(role, s)).map((s) => ({ label: SEGS[s].label, href: `/pembelian/${s}${q}`, active: s === active })));
  return tabs.length > 1 ? tabs : []; // finance has Utang alone: one tab leads nowhere
};
export const HOME = (role: string) => (role === "finance" ? "/pembelian/utang" : "/pembelian/po");

const idr = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
// House format "Rp1.600.000": Intl puts a no-break space after "Rp" (audit V3).
export const rp = (n: number | null | undefined) => (n == null ? "-" : idr.format(Number(n)).replace(/\s/g, ""));
// NAV-4 list search (audit E2-14): case-insensitive match of the query against a row's fields.
export const matches = (cari: string, ...fields: (string | null | undefined)[]) =>
  !cari || fields.filter(Boolean).join(" ").toLocaleLowerCase("id").includes(cari.toLocaleLowerCase("id"));
/** The discount of a PO line in words (0527), empty without one: "10% dari Rp10.000". */
export const discountText = (l: { list_price?: number | null; discount_pct?: number | null; discount_rp?: number | null }) =>
  l.list_price == null ? "" : `Diskon ${l.discount_pct != null ? `${qty(l.discount_pct)}%` : rp(l.discount_rp)} dari ${rp(l.list_price)}`;
export const qty = (n: number | string) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 4 }).format(Number(n));
export const date = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(iso.length === 10 ? `${iso}T00:00:00+07:00` : iso));

export const PO_STATE: Record<PoState, { label: string; tone: StatusTone }> = {
  draft: { label: "Draf", tone: "draft" }, sent: { label: "Terkirim", tone: "warning" }, partially_received: { label: "Diterima sebagian", tone: "warning" },
  received: { label: "Diterima", tone: "success" }, cancelled: { label: "Dibatalkan", tone: "locked" },
};
// An order the supplier will not finish is closed (0294): its state is `received`, its goods are not all there.
export const poState = (po: { state: PoState; closed_short_reason?: string | null }) => (po.closed_short_reason ? { label: "Ditutup, tidak lengkap", tone: "locked" as StatusTone } : PO_STATE[po.state]);
/** A PO that is not finished: the list shows these first. */
export const runs = (po: { state: PoState }) => po.state === "draft" || po.state === "sent" || po.state === "partially_received";
/** The status filter of the PO list (?status=); anything else is no filter. */
export const poStateOf = (v: unknown): PoState | undefined => (typeof v === "string" && Object.hasOwn(PO_STATE, v) ? (v as PoState) : undefined);
// What a sent PO still waits for: its active lines not received in full; none for a draft, a finished or a cancelled PO.
export const openLines = (po: Pick<PoDetail, "state" | "lines">) =>
  po.state === "sent" || po.state === "partially_received" ? po.lines.filter((l) => l.active && Number(l.received) < Number(l.ordered)) : [];
// The owner's approval of a draft at or above SET-43 (0196), on the PO list and the PO page; null when it needs none.
export const poApprovalBadge = (a: PoApproval | undefined): { label: string; tone: StatusTone } | null =>
  !a?.needed ? null
  : a.request?.state === "approved" ? { label: "Disetujui Owner", tone: "success" }
  : a.request?.state === "pending" ? { label: "Menunggu Owner", tone: "warning" }
  : a.request?.state === "rejected" ? { label: "Ditolak Owner", tone: "danger" }
  : { label: "Perlu persetujuan Owner", tone: "warning" };
/** What the list says of a PO: a draft the owner approved is ready to send, and once it is sent the approval is history (the PO page tells it). */
export const poBadges = (po: Parameters<typeof poState>[0], a: PoApproval | undefined): { label: string; tone: StatusTone }[] => {
  const state = poState(po), owner = poApprovalBadge(a);
  if (a?.needed && a.request?.state === "approved") return [po.state === "draft" ? { label: "Draf, siap dikirim", tone: "warning" } : state];
  return owner ? [state, owner] : [state];
};
// what is to pay stands first, the nearest due date on top; the rest by due date, newest first
export const byDue = <T extends { state: string; due_date: string }>(xs: T[]) => [...xs].sort((a, b) => Number(b.state === "open") - Number(a.state === "open")
  || (a.state === "open" ? a.due_date.localeCompare(b.due_date) : b.due_date.localeCompare(a.due_date)));
// an expense without a supplier number is numbered by its whole id: its last eight characters are enough to tell two apart
export const invoiceNo = (n: string) => n.replace(/^EXP-[0-9A-F]{24}([0-9A-F]{8})$/, "EXP-$1");
export const INVOICE_STATE: Record<InvoiceState, { label: string; tone: StatusTone }> = {
  open: { label: "Belum lunas", tone: "warning" }, paid: { label: "Lunas", tone: "success" }, reversed: { label: "Dibatalkan", tone: "locked" },
};
export const RETURN_REASON: Record<ReturnReason, string> = {
  expired: "Kedaluwarsa", near_expiry: "Hampir kedaluwarsa", damaged: "Rusak", recalled: "Ditarik produsen", wrong_item: "Salah kirim", quality: "Mutu tidak sesuai", other: "Lainnya",
};
export const TRANSFER_STATE: Record<string, { label: string; tone: StatusTone }> = {
  posted: { label: "Selesai", tone: "success" }, sent: { label: "Dalam perjalanan", tone: "warning" }, received: { label: "Diterima", tone: "success" },
  cancelled: { label: "Dibatalkan", tone: "locked" },
};
// A transfer received short or damaged (0247).
export const SHORTAGE: Record<Shortage, string> = {
  urgent: "Mendesak, di luar jam pemasok", outside_area: "Pemasok tidak mengirim ke daerah ini", distributor_empty: "Stok pemasok kosong",
};
export const DIFFERENCE_KIND = { damaged: "Datang rusak", missing: "Tidak datang" } as const;
/** The badge of a transfer on its own page: a received one says whether something is still open. */
export const transferBadge = (t: Pick<TransferCase, "state" | "differences">): { label: string; tone: StatusTone } =>
  t.state !== "received" || t.differences.length === 0 ? TRANSFER_STATE[t.state] ?? { label: "Status tidak dikenal", tone: "neutral" }
  : t.differences.some((d) => d.open > 0) ? { label: "Selisih belum diputuskan", tone: "warning" }
  : t.differences.some((d) => d.waiting) ? { label: "Menunggu persetujuan", tone: "warning" }
  : { label: "Diterima dengan selisih", tone: "success" };
export const METHOD: Record<string, string> = { cash: "Tunai", bank_transfer: "Transfer bank" };
export const CREDIT_STATE: Record<string, { label: string; tone: StatusTone }> = {
  expected: { label: "Nota kredit ditunggu", tone: "warning" }, received: { label: "Nota kredit diterima", tone: "success" }, written_off: { label: "Dihapusbukukan", tone: "locked" },
};

// A form with a page of its own leaves for the page that shows the result; `?ok=` names what was saved there (frame.Saved).
export const SAVED: Record<string, string> = {
  pemasok: "Pemasok ditambahkan.", ubah: "Pemasok disimpan.", po: "PO dibuat sebagai draf.", "ubah-po": "PO disimpan.", terima: "Barang diterima ke gudang.",
  siap: "Penerimaan disiapkan. Apoteker mengonfirmasinya sebelum barang masuk stok.", izin: "Izin pemasok disimpan.",
  retur: "Retur dicatat. Nota kredit ditunggu dari pemasok.", transfer: "Transfer dikirim.", "terima-transfer": "Transfer diterima.",
  "terima-selisih": "Barang yang baik masuk stok. Manajer cabang pengirim memutuskan selisihnya.", faktur: "Faktur dicatat.",
  bayar: "Pembayaran dicatat dan dibagi ke fakturnya.", muka: "Uang muka dicatat. Pakai untuk fakturnya setelah barang dan fakturnya datang.",
};
export const withOk = (path: string, ok: string) => `${path}${path.includes("?") ? "&" : "?"}ok=${ok}`;

// Why Kirim Transfer has no form, or null. Destinations are names only (purchasing_context.destinations, 0234).
export const transferBlock = (destinations: number, batches: number): string | null =>
  destinations === 0 ? "Hanya ada satu cabang, jadi belum ada tujuan transfer."
  : batches === 0 ? "Belum ada stok yang bisa dikirim dari cabang ini."
  : null;
export const NO_INVOICE = "Belum ada penerimaan yang menunggu faktur di cabang ini.";
export const NO_RETURN = "Belum ada batch dari pemasok aktif yang masih bisa diretur dari cabang ini.";

// Goods received without an order at or above SET-43 (0234): what the owner decided.
export const REVIEW_STATE: Record<string, { label: string; tone: StatusTone }> = {
  pending: { label: "Menunggu persetujuan Owner", tone: "warning" }, approved: { label: "Disetujui Owner", tone: "success" },
  rejected: { label: "Ditolak Owner", tone: "danger" }, cancelled: { label: "Permintaan dibatalkan", tone: "locked" },
};
export const PAY_BLOCK: Record<PayableBlock, string> = {
  owner_review_pending: "Barangnya datang tanpa PO dan menunggu persetujuan Owner, jadi faktur ini belum dapat dibayar.",
  owner_review_refused: "Owner menolak barang yang datang tanpa PO ini, jadi fakturnya tidak dapat dibayar.",
  owner_review_cancelled: "Permintaan persetujuan untuk barang tanpa PO ini ditarik kembali, jadi fakturnya belum dapat dibayar.",
};
/** What takes the block away, and the short word of it in the list. */
export const PAY_UNBLOCK: Record<PayableBlock, { how: string; label: string; tone: StatusTone }> = {
  owner_review_pending: { how: "Owner memutuskannya di Persetujuan", label: "Menunggu persetujuan Owner", tone: "warning" },
  owner_review_refused: { how: "Kembalikan barangnya lewat Retur ke Pemasok lalu pakai nota kreditnya, atau ajukan lagi dari halaman penerimaannya", label: "Ditolak Owner", tone: "danger" },
  owner_review_cancelled: { how: "Ajukan lagi ke Owner dari halaman penerimaannya", label: "Belum disetujui Owner", tone: "warning" },
};
export const RECEIPT_BLOCK: Record<ReceiptBlocker, string> = {
  receipt_reversed: "Penerimaan ini sudah dikoreksi.",
  receipt_invoiced: "Penerimaan ini sudah difakturkan. Batalkan fakturnya dulu bila penerimaannya salah.",
  receipt_used: "Barangnya sudah dipakai, dipindahkan, atau dihitung, jadi penerimaannya tidak dapat dikoreksi lagi. Pakai Retur ke Pemasok atau hitung stok.",
};
export const LICENCE_KIND = { distributor: "Distributor obat (PBF)", produsen: "Pabrik obat" } as const;
/** Whole days from `today` to a date (both YYYY-MM-DD). */
export const daysTo = (today: string, d: string) => Math.round((Date.parse(d) - Date.parse(today)) / 86_400_000);
/** The account a supplier is paid on (GF-9). */
export const accountText = (a: { bank: string; number: string; holder: string }) => `${a.bank} ${a.number} a.n. ${a.holder}`;
