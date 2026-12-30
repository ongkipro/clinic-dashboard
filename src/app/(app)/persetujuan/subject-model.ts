// What one approval decides, in the approver's words (FLOW-01, PR-37, UX-26): the facts, the old and new values, what a decision does,
// and the record it belongs to. Pure; tested in tests/approvals/subject-model.test.ts. No internal code, id or setting key is ever text.
import type { Role } from "../../../auth/policy";
import { type ApprovalSubject, rupiah } from "../../../modules/approvals/inbox";
import { groupOf, SETTING_BY_KEY } from "../../../modules/settings/registry";
import { accessFor } from "../../../modules/settings/settings";
import { formatValue, type Value } from "../../../modules/settings/spec";
import type { TenderMethod } from "../../../modules/cashier/kasir/kasir";
import { TENDER, when as at } from "../kasir/labels";
import { canSee } from "../pembelian/labels";
import { plain } from "../pengaturan/wording";
import { bothParts, causeLabel, GIVEN, IN_DOUBT, KIND, UNUSED } from "../piutang/refund-model";
import { UNFIT_LABEL } from "../stok/labels";

const COUNTED: [string, string] = ["Seharusnya", "Hasil hitung"];
export type SubjectChange = { label: string; before: string; after: string; heads?: [string, string] }; // heads: instead of "Sebelum", "Sesudah"
export type SubjectLine = { title: string; detail: string; before?: string; after: string; heads?: [string, string]; note?: string };
export type SubjectView = {
  facts: { label: string; value: string }[];
  changes: SubjectChange[];
  lines: SubjectLine[];
  linesLabel: string;
  impact: string[];
  amount?: string | null; // the amount when the approval row carries none: an estimate; null when this role sees no cost
  link: { href: string; label: string } | null;
};
type State = "pending" | "approved" | "rejected" | "cancelled";

const qf = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 4 });
const day = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" });
const date = (iso: string) => day.format(new Date(iso.length === 10 ? `${iso}T00:00:00+07:00` : iso));
const month = (key: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${key}-01T00:00:00Z`));
const signed = (n: number) => (n < 0 ? `−${rupiah(-n)}` : n > 0 ? `+${rupiah(n)}` : rupiah(0));
const amountOf = (n: number, unit: string) => `${qf.format(n)} ${unit}`;
const who = (n: string | null) => n ?? "Belum ada";

type Po = Extract<ApprovalSubject, { kind: "purchase_order_request" }>;
function poLines(s: Po): SubjectLine[] {
  const prev = new Map((s.previous?.lines ?? []).map((l) => [l.item_id, l]));
  const text = (l: Po["lines"][number]) => `${amountOf(l.quantity, l.unit)} × ${rupiah(l.unit_price)}`;
  const now = s.lines.map((l): SubjectLine => {
    const p = prev.get(l.item_id);
    const sub = `Subtotal ${rupiah(Math.round(l.quantity * l.unit_price))}`;
    if (!s.previous) return { title: l.name, detail: sub, after: text(l) };
    if (!p) return { title: l.name, detail: sub, before: "Belum ada", after: text(l), note: "Item baru" };
    return p.quantity === l.quantity && p.unit_price === l.unit_price ? { title: l.name, detail: sub, after: text(l), note: "Tidak berubah" } : { title: l.name, detail: sub, before: text(p), after: text(l) };
  });
  const gone = (s.previous?.lines ?? []).filter((p) => !s.lines.some((l) => l.item_id === p.item_id));
  return [...now, ...gone.map((p): SubjectLine => ({ title: p.name, detail: "Tidak dipesan lagi", before: text(p), after: "Dihapus" }))];
}

// What is asked, in a few words, for a row of the list ("Penyesuaian stok: Kasa Steril dan 2 batch lain"). Null when the type says it all.
export function subjectTitle(s: ApprovalSubject): string | null {
  switch (s.kind) {
    case "purchase_order_request": return `${s.number} ke ${s.supplier}`;
    case "goods_receipt_review": return `dari ${s.supplier}`;
    case "stock_count": return s.lines.length === 0 ? `${qf.format(s.total)} batch dihitung` : s.lines.length === 1 ? s.lines[0].name : `${s.lines[0].name} dan ${qf.format(s.lines.length - 1)} batch lain`;
    case "stock_disposal": return `${s.name}, ${amountOf(s.quantity, s.unit)}`;
    case "transfer_decision": return `${s.name}, ${amountOf(s.lost, s.unit)}`;
    case "invoice": return `tagihan ${s.number}`;
    case "invoice_line": return `${s.item}, tagihan ${s.number}`;
    case "refund": return s.type === "balance" ? "pencairan saldo" : `${s.item}, tagihan ${s.number}`;
    case "receivable": return `sejak ${date(s.created_at)}`;
    case "cash_shift_count": return `${s.cashier ? `kasir ${s.cashier}` : "shift"}, ${date(s.opened_at)}`;
    case "payout_batch": return month(s.period);
    case "pay_sheet": return month(s.period);
    case "commission_sale_attribution": return `tagihan ${s.number}`;
    case "commission_performer_correction": return `pelaksana ${s.treatment}`;
    case "guiding_bc_assignment": return s.guiding ? `BC Pembimbing menjadi ${s.guiding}` : "BC Pembimbing";
    case "setting_version": { const def = SETTING_BY_KEY.get(s.key); return def ? plain(def).label : null; }
    case "letter_correction": return "surat dokter";
    case "patient_merge_shortage": return s.patient;
    case "supplier_write_off_request": return `retur ke ${s.supplier}`;
    case "payment_method_correction": return `struk ${s.number}`;
    case "payment_cancellation": return `struk ${s.number}`;
    case "petty_cash_count": return `${s.branch}, ${date(s.counted_at)}`;
    case "handover_settlement": return `${s.name}, ${qf.format(s.quantity)} unit`;
  }
}

// `amount` is the approval's own amount; `branchId` the approval's branch (for a page that picks a branch).
export function subjectView(s: ApprovalSubject, a: { role: Role; state: State; amount: number | null; branchId: string | null }): SubjectView | null {
  const v: SubjectView = { facts: [], changes: [], lines: [], linesLabel: "", impact: [], link: null };
  const open = a.state === "pending";
  const amount = a.amount ?? 0;
  switch (s.kind) {
    case "purchase_order_request":
      v.facts = [
        { label: "Nomor PO", value: s.number }, { label: "Pemasok", value: s.supplier },
        ...(s.expected_date ? [{ label: "Perkiraan tiba", value: date(s.expected_date) }] : []),
        ...(s.note ? [{ label: "Catatan PO", value: s.note }] : []),
        { label: "Perlu Owner mulai", value: rupiah(s.owner_from) },
      ];
      if (s.previous) {
        const p = s.previous;
        const when = (d: string | null) => (d ? date(d) : "Belum diisi");
        v.changes = [{ label: p.state === "superseded" ? "Total PO (disetujui sebelumnya)" : "Total PO (ditolak sebelumnya)", before: rupiah(p.amount), after: rupiah(s.amount) },
          ...(p.expected_date !== s.expected_date ? [{ label: "Perkiraan tiba", before: when(p.expected_date), after: when(s.expected_date) }] : []),
          ...(p.note !== s.note ? [{ label: "Catatan PO", before: p.note ?? "Tanpa catatan", after: s.note ?? "Tanpa catatan" }] : [])];
      }
      v.lines = poLines(s);
      v.linesLabel = "Item yang dipesan";
      v.impact = [`Bila disetujui, PO boleh dikirim ke ${s.supplier}. PO tidak terkirim sendiri; tim pembelian yang mengirimnya.`,
        "Bila isi PO diubah setelah disetujui, persetujuan harus diminta lagi."];
      v.link = { href: `/pembelian/po/${s.po_id}`, label: "Buka PO" };
      return v;
    case "goods_receipt_review":
      v.facts = [{ label: "Pemasok", value: s.supplier }, { label: "Diterima", value: date(s.received_at) }, { label: "Nomor surat jalan", value: s.delivery_note ?? "Tidak dicatat" },
        { label: "Perlu Owner mulai", value: rupiah(s.owner_from) },
        ...(s.week_entries > 1 ? [{ label: "Pembelian dari pemasok ini", value: `Total 7 hari ${rupiah(s.week_total)}, ${qf.format(s.week_entries)} kali` }] : [])];
      v.lines = s.lines.map((l): SubjectLine => ({ title: l.name, detail: `Batch ${l.batch_no} · kedaluwarsa ${date(l.expiry)}`, after: l.unit_price === null ? amountOf(l.quantity, l.unit) : `${amountOf(l.quantity, l.unit)} × ${rupiah(l.unit_price)}` }));
      v.linesLabel = "Barang yang diterima";
      v.impact = s.reversed ? ["Penerimaan ini sudah dikoreksi. Tidak ada yang perlu dibayar."]
        : ["Barang sudah masuk stok tanpa PO. Bila disetujui, tagihannya boleh dibayar.", "Bila ditolak, tagihannya tetap tidak dapat dibayar. Kembalikan barangnya lewat Retur Pemasok."];
      v.link = s.receipt_id ? { href: `/pembelian/penerimaan/${s.receipt_id}`, label: "Buka penerimaan" } : null;
      return v;
    case "stock_count": {
      const same = s.total - s.lines.length;
      const values = s.lines.map((l) => l.value);
      v.link = { href: `/stok/opname/${s.count_id}`, label: "Buka hitung stok" };
      if (s.hidden) {
        v.facts = [{ label: "Dihitung mulai", value: date(s.started_at) }, { label: "Batch dihitung", value: `${qf.format(s.total)} batch` }];
        v.impact = ["Stok dihitung tanpa melihat jumlah di sistem. Penyetuju membandingkan hasil hitung dengan jumlah di sistem."];
        v.amount = null;
        return v;
      }
      v.facts = [{ label: "Dihitung mulai", value: date(s.started_at) }, ...(s.blind ? [{ label: "Cara hitung", value: "Tanpa melihat jumlah di sistem" }] : []), { label: "Batas selisih", value: `${qf.format(s.threshold_pct)}%` },
        { label: "Batch dihitung", value: `${qf.format(s.total)} batch, ${qf.format(s.lines.length)} berselisih${same > 0 ? `, ${qf.format(same)} cocok` : ""}` }];
      v.lines = s.lines.map((l): SubjectLine => {
        const d = l.counted_qty - l.system_qty;
        return { title: l.name, detail: [`Batch ${l.batch_no}`, l.expiry && `kedaluwarsa ${date(l.expiry)}`, l.depot].filter(Boolean).join(" · "),
          before: amountOf(l.system_qty, l.unit), after: amountOf(l.counted_qty, l.unit), heads: ["Jumlah di sistem", "Hasil hitung"],
          note: `Selisih ${d > 0 ? "+" : "−"}${amountOf(Math.abs(d), l.unit)}${l.value !== null ? `, sekitar ${signed(l.value)}` : l.uncosted ? ", harga modal belum ada" : ""}` };
      });
      v.linesLabel = "Stok yang berubah";
      v.impact = [open ? "Bila disetujui, stok di sistem mengikuti hasil hitung di atas." : "Stok di sistem mengikuti hasil hitung bila disetujui."];
      v.amount = values.some((x) => x !== null) ? `Perkiraan selisih ${signed(values.reduce<number>((t, x) => t + (x ?? 0), 0))}` : null;
      if (v.amount) v.impact.push(`Perkiraan memakai harga modal terakhir${s.lines.some((l) => l.uncosted) ? "; item tanpa harga modal belum terhitung" : ""}.`);
      return v;
    }
    case "stock_disposal":
      v.facts = [{ label: "Item", value: s.name }, { label: "Batch", value: [s.batch_no, s.expiry && `kedaluwarsa ${date(s.expiry)}`].filter(Boolean).join(" · ") },
        { label: "Jumlah dimusnahkan", value: `${amountOf(s.quantity, s.unit)}${s.vial ? " (sisa vial)" : ""}` }, { label: "Sebab", value: UNFIT_LABEL[s.cause] ?? "Tidak layak pakai" },
        ...(s.witness ? [{ label: "Saksi", value: s.witness }] : []), ...(s.depot ? [{ label: "Lokasi", value: s.depot }] : [])];
      if (open) v.changes = [{ label: "Sisa stok batch ini", before: amountOf(s.batch_qty, s.unit), after: amountOf(Math.max(0, s.batch_qty - s.quantity), s.unit) }];
      v.impact = [`Bila disetujui, ${amountOf(s.quantity, s.unit)} keluar dari stok.${s.uncosted ? " Harga modal item ini belum ada, jadi nilainya belum terhitung." : ""}`];
      // Pemusnahan is the pharmacist's and the owner's page; a manager opens the item.
      v.link = a.role === "owner" ? { href: `/stok/pemusnahan${a.branchId ? `?cabang=${a.branchId}` : ""}`, label: "Buka Pemusnahan" } : { href: `/stok/item/${s.item_id}`, label: "Buka item stok" };
      return v;
    case "transfer_decision":
      v.facts = [{ label: "Transfer", value: `${s.from_branch} ke ${s.to_branch}` }, { label: "Item", value: s.name }, { label: "Batch", value: [s.batch_no, s.expiry && `kedaluwarsa ${date(s.expiry)}`].filter(Boolean).join(" · ") },
        { label: "Dikirim", value: amountOf(s.sent, s.unit) }, { label: s.difference === "damaged" ? "Datang rusak" : "Tidak datang", value: amountOf(s.short, s.unit) },
        ...(s.special ? [{ label: "Pengawasan", value: "Obat dalam daftar khusus" }] : [])];
      v.lines = [{ title: s.name, detail: `Batch ${s.batch_no}`, after: `${amountOf(s.lost, s.unit)} dinyatakan ${s.difference === "damaged" ? "rusak" : "hilang"}`,
        ...(s.found_from + s.found_to > 0 ? { note: `${amountOf(s.found_from + s.found_to, s.unit)} ditemukan dan kembali ke stok` } : {}) }];
      v.linesLabel = "Yang diputuskan";
      v.impact = [`Bila disetujui, kerugiannya menjadi beban ${s.from_branch}.${s.uncosted ? " Sebagian harga modal belum ada, jadi nilainya belum lengkap." : ""}`, "Bila ditolak, selisihnya terbuka lagi dan perlu diputuskan ulang."];
      v.link = { href: `/pembelian/transfer/${s.transfer_id}`, label: "Buka transfer" };
      return v;
    case "invoice":
      v.facts = [{ label: "Nomor tagihan", value: s.number }, { label: "Terbit", value: date(s.issued_at) }, { label: "Isi", value: `${qf.format(s.items)} item` }, { label: "Sudah dibayar", value: rupiah(s.paid) }];
      v.changes = [{ label: "Total tagihan", before: rupiah(s.total), after: "Dibatalkan" }];
      v.impact = ["Bila disetujui, tagihan ini batal dan tidak dapat dibayar lagi. Paket dan obat yang belum diserahkan dari tagihan ini ikut batal."];
      v.link = { href: `/kasir/${s.invoice_id}`, label: "Buka tagihan" };
      return v;
    case "invoice_line":
      v.facts = [{ label: "Nomor tagihan", value: s.number }, { label: "Item", value: `${s.item}${s.quantity > 1 ? ` × ${qf.format(s.quantity)}` : ""}` }, { label: "Diskon", value: rupiah(amount) }];
      v.changes = [{ label: "Harga item", before: rupiah(s.gross), after: rupiah(s.gross - amount) }];
      v.impact = [`Bila disetujui, pasien membayar ${rupiah(amount)} lebih sedikit untuk item ini.`];
      v.link = { href: `/kasir/${s.invoice_id}`, label: "Buka tagihan" };
      return v;
    case "refund": {
      const parts = bothParts(amount, s.unused);
      v.facts = [...(s.type === "balance" ? [] : [{ label: "Nomor tagihan", value: s.number ?? "Belum ada" }, { label: "Item", value: s.item ?? "Item" }, { label: "Harga item", value: rupiah(s.line_total ?? 0) }]),
        ...(s.type ? [{ label: "Jenis", value: KIND[s.type] }] : []), ...(s.cause ? [{ label: "Penyebab", value: causeLabel(s.cause) ?? "" }] : []),
        ...(parts ? [{ label: UNUSED, value: rupiah(parts.unused) }, { label: GIVEN, value: rupiah(parts.given) }] : []),
        ...(s.given != null ? [{ label: "Potongan sebelumnya di item ini", value: rupiah(s.given) }] : []),
        ...(s.returned ? [{ label: "Barang kembali", value: `${qf.format(s.returned)}, ${s.goods_left === false ? "belum keluar dari klinik" : "tidak dijual lagi"}` }] : [])];
      if (open) v.changes = [{ label: s.type === "balance" ? "Saldo pasien" : "Uang pasien di item ini", before: rupiah(s.held), after: rupiah(s.held - amount) }];
      v.impact = [s.destination === "balance" ? `Bila disetujui, ${rupiah(amount)} langsung masuk saldo pasien.`
        : `Bila disetujui, ${rupiah(s.fee ? s.money ?? amount : amount)} boleh dikembalikan ke pasien. Uang keluar saat pembayarannya dicatat.`,
      ...(s.fee ? [`${rupiah(s.fee)} dari ${rupiah(amount)} dipakai untuk biaya konsultasi.`] : []),
      ...(s.money != null && s.cash != null ? [s.by_paylater ? `Kembali lewat ${s.provider_method === "voucher" ? "platform vouchernya" : "penyedia paylater"}, bukan tunai atau transfer.` : s.cash === 0 ? "Dibayar lewat transfer, sesuai cara pasien membayar." : s.cash >= s.money ? "Dibayar tunai, sesuai cara pasien membayar."
        : `Dibayar ${rupiah(s.cash)} tunai dan ${rupiah(s.money - s.cash)} lewat transfer.`] : [])];
      if (s.in_doubt) v.impact.unshift(IN_DOUBT);
      if (parts) v.impact.push(`Hanya bagian yang sudah diberikan, ${rupiah(parts.given)}, mengurangi pendapatan klinik.`);
      v.link = { href: `/piutang/refund/${s.refund_id}`, label: "Buka refund" };
      return v;
    }
    case "receivable":
      v.facts = [{ label: "Piutang sejak", value: date(s.created_at) }, { label: "Nilai awal", value: rupiah(s.amount) }, { label: "Sudah dibayar", value: rupiah(s.collected) }];
      v.changes = [{ label: "Sisa piutang", before: rupiah(open ? s.amount - s.collected : amount), after: rupiah(0) }];
      v.impact = ["Bila disetujui, sisa piutang ini tidak ditagih lagi ke pasien."];
      v.link = { href: `/piutang/${s.receivable_id}`, label: "Buka piutang" };
      return v;
    case "cash_shift_count": {
      const d = s.counted - s.expected;
      v.facts = [{ label: "Kasir", value: s.cashier ?? "Staf" }, { label: "Shift dibuka", value: date(s.opened_at) }, { label: "Batas selisih untuk Manajer", value: rupiah(s.threshold) },
        ...(s.first !== null ? [{ label: "Hitungan pertama", value: rupiah(s.first) }] : [])];
      v.changes = [{ label: "Uang di laci", before: rupiah(s.expected), after: rupiah(s.counted), heads: COUNTED }];
      v.impact = [d === 0 ? "Hitungan pertama berbeda, hitungan ulang sama dengan sistem. Bila disetujui, shift ditutup. Bila ditolak, kasir menghitung ulang."
        : `Selisih ${signed(d)} (${d < 0 ? "uang kurang" : "uang lebih"}). Bila disetujui, shift ditutup dan selisih dicatat sebagai ${d < 0 ? "biaya cabang" : "pendapatan lain"}. Bila ditolak, kasir menghitung ulang, atau cukup menjelaskan bila uangnya sudah dibagi.`];
      v.link = { href: `/kasir/tutup/${s.shift_id}`, label: "Buka shift kasir" };
      return v;
    }
    case "payment_method_correction": {
      const [from, to] = [TENDER[s.from as TenderMethod] ?? s.from, TENDER[s.to as TenderMethod] ?? s.to];
      v.facts = [{ label: "Nomor struk", value: s.number }, { label: "Kasir", value: s.cashier ?? "Staf" }, { label: "Diterima", value: at(s.received_at) },
        ...(s.reference ? [{ label: "Nomor referensi", value: s.reference }] : [])];
      v.changes = [{ label: "Metode pembayaran", before: from, after: to, heads: ["Tercatat", "Seharusnya"] }];
      v.impact = [`Periksa dulu ${s.to === "cash" ? "uang tunainya di laci" : `buktinya di ${s.to === "edc" ? "mesin EDC" : s.to === "transfer" ? "rekening klinik" : "aplikasi QRIS klinik"}`}. Bila disetujui, ${rupiah(s.amount)} pindah dari ${from} ke ${to} di hitungan kasir, setoran, dan buku besar. Jumlahnya tidak berubah.`,
        "Bila ditolak, metodenya tetap seperti tercatat."];
      v.link = { href: `/kasir/struk/${s.receipt_id}`, label: "Buka struk" };
      return v;
    }
    case "payment_cancellation": { // 0490
      const cash = s.tenders.filter((t) => t.method === "cash").reduce((t, x) => t + x.amount, 0), card = s.tenders.some((t) => t.method === "edc"), other = s.tenders.some((t) => !["cash", "edc"].includes(t.method));
      v.facts = [{ label: "Nomor struk", value: s.number }, { label: "Nomor tagihan", value: s.bill }, { label: "Kasir", value: s.cashier ?? "Staf" }, { label: "Diterima", value: at(s.received_at) }];
      v.changes = s.tenders.map((t) => ({ label: TENDER[t.method as TenderMethod] ?? t.method, before: rupiah(t.amount), after: rupiah(0) }));
      v.impact = [`Bila disetujui, ${rupiah(s.amount)} keluar dari hitungan shift ini dan tagihannya terbuka lagi. Komisi dan PPN dari pembayaran ini ikut ditarik. Struknya tetap tersimpan dengan tanda dibatalkan.`,
        ...(cash > 0 ? [`Pastikan ${rupiah(cash)} tunai sudah dikembalikan ke pasien, atau memang tidak pernah diterima.`] : []),
        ...(card ? ["Pastikan transaksinya juga sudah dibatalkan (void) di mesin EDC."] : []), ...(other ? ["Pastikan uang yang masuk ke rekening klinik sudah dikembalikan, atau akan dicatat di tagihan yang benar."] : []),
        "Bila ditolak, pembayaran tetap seperti tercatat."];
      v.link = { href: `/kasir/struk/${s.receipt_id}`, label: "Buka struk" };
      return v;
    }
    case "petty_cash_count": {
      const d = s.counted - s.book;
      v.facts = [{ label: "Cabang", value: s.branch }, { label: "Dihitung oleh", value: s.counter ?? "Staf" }, { label: "Dihitung", value: date(s.counted_at) }, { label: "Batas selisih untuk Manajer", value: rupiah(s.threshold) }];
      v.changes = [{ label: "Kas kecil", before: rupiah(s.book), after: rupiah(s.counted), heads: COUNTED }];
      v.impact = [`Selisih ${signed(d)} (${d < 0 ? "uang kurang" : "uang lebih"}). Bila disetujui, selisih dicatat sebagai ${d < 0 ? "biaya cabang" : "pendapatan lain"} dan saldo kas kecil mengikuti hasil hitung. Bila ditolak, saldo tidak berubah dan kas kecil dihitung ulang.`];
      v.link = { href: `/keuangan/kas-kecil?cabang=${s.branch_id}`, label: "Buka kas kecil" };
      return v;
    }
    case "pay_sheet": {
      const known = open || a.state === "approved"; // sent back it counts afresh (0500)
      v.facts = [{ label: "Bulan", value: month(s.period) }, ...(known ? [{ label: "Penerima", value: `${qf.format(s.people)} staf` }, { label: "Uang duduk", value: rupiah(s.seat) }, ...([["Koreksi bulan lalu", s.correction], ["Bonus dan tambahan", s.bonus], ["Potongan", -s.deduction], ["Pajak dipotong", -s.tax], ["Komisi", s.commission]] as const)
        .filter(([, x]) => x !== 0).map(([label, x]) => ({ label, value: rupiah(x) })), { label: "Dibayarkan", value: rupiah(s.amount) }] : [])];
      if (s.previous && known) v.changes = [{ label: `Dibanding ${month(s.previous.period)}`, before: rupiah(s.previous.amount), after: rupiah(s.amount) }];
      v.impact = ["Bila disetujui, Keuangan membayarnya sekali untuk setiap orang, komisinya ikut. Bila ditolak, rekap kembali menjadi draf."];
      v.link = { href: `/staf/bayaran?bulan=${s.period}`, label: "Buka rekap bayaran" };
      return v;
    }
    case "payout_batch": {
      // a rejected or withdrawn batch lost its lines, or holds those of a later submit (0102): its figures are no longer known
      const known = open || a.state === "approved";
      v.facts = [{ label: "Periode", value: month(s.period) },
        ...(known ? [{ label: "Penerima", value: `${qf.format(s.recipients)} staf` }, { label: "Komisi", value: rupiah(s.gross) }, { label: "Penyesuaian", value: signed(s.adjustments) }, { label: "Dibayarkan", value: rupiah(s.net) }, ...(s.pay_on ? [{ label: "Tanggal bayar", value: date(s.pay_on) }] : [])] : [])];
      if (s.previous && known) v.changes = [{ label: `Dibanding ${month(s.previous.period)}`, before: rupiah(s.previous.net), after: rupiah(s.net) }];
      v.impact = ["Bila disetujui, batch ini siap dibayarkan oleh Keuangan. Bila ditolak, batch kembali menjadi draf."];
      v.link = { href: `/komisi/batch/${s.batch_id}`, label: "Buka batch komisi" };
      return v;
    }
    case "commission_sale_attribution":
      v.facts = [{ label: "Nomor tagihan", value: s.number }];
      v.changes = [{ label: "BC Closing", before: who(s.closing_before), after: who(s.closing) }, { label: "BC Pembimbing", before: who(s.guiding_before), after: who(s.guiding) }];
      v.impact = ["Bila disetujui, komisi tagihan ini dihitung ulang untuk staf yang baru."];
      v.link = { href: `/kasir/${s.invoice_id}`, label: "Buka tagihan" };
      return v;
    case "commission_performer_correction":
      v.facts = [{ label: "Tindakan", value: s.treatment }, { label: "Selesai", value: date(s.finished_at) }, ...(s.number ? [{ label: "Nomor tagihan", value: s.number }] : [])];
      v.changes = [{ label: "Pelaksana", before: s.before, after: s.after }];
      v.impact = ["Rekam medis sudah mencatat pelaksana yang baru. Bila disetujui, komisi tindakan ini pindah kepadanya."];
      v.link = s.invoice_id ? { href: `/kasir/${s.invoice_id}`, label: "Buka tagihan" } : { href: `/pasien/${s.patient_id}`, label: "Buka data pasien" };
      return v;
    case "guiding_bc_assignment":
      v.changes = [{ label: "BC Pembimbing", before: who(s.guiding_before), after: who(s.guiding) }];
      v.impact = ["Bila disetujui, pasien ini didampingi BC yang baru mulai saat itu."];
      v.link = { href: `/pasien/${s.patient_id}`, label: "Buka data pasien" };
      return v;
    case "setting_version": {
      const row = SETTING_BY_KEY.get(s.key);
      const def = row && plain(row); // the words of the Pengaturan page
      if (!def || def.kind !== "value") return null; // the page says it cannot be shown
      v.facts = [{ label: "Pengaturan", value: def.label }];
      const before = (s.before ?? def.default) as Value; // a field an older value lacks has the registry default (as settings.keepHeld)
      const after = s.value as Value;
      const fields = (x: Value) => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, Value>) : {});
      const all = def.spec.t === "obj"
        ? def.spec.f.map((f) => ({ label: f.l, before: formatValue(f.s, fields(before)[f.k] ?? fields(def.default)[f.k] ?? null), after: formatValue(f.s, fields(after)[f.k] ?? null) }))
        : [{ label: "Nilai", before: formatValue(def.spec, before), after: formatValue(def.spec, after) }];
      const changed = all.filter((c) => c.before !== c.after);
      v.changes = changed.length > 0 ? changed : all;
      v.impact = [changed.length > 0 ? "Bila disetujui, nilai baru dipakai untuk pekerjaan berikutnya. Catatan yang sudah ada tidak berubah." : "Nilai yang diajukan sama dengan yang berlaku."];
      if (accessFor(def, a.role)) v.link = { href: `/pengaturan/${def.group}${def.scope === "branch" && s.branch_id ? `?cabang=${s.branch_id}` : ""}`, label: `Buka Pengaturan › ${groupOf(def.group)?.label ?? ""}` };
      return v;
    }
    case "patient_merge_shortage":
      v.facts = [{ label: "Pasien yang kurang", value: `${s.patient} (${s.mrn})` }, { label: "Dipakai oleh", value: `${s.used_by} (${s.used_by_mrn})` },
        { label: "Data dipisahkan", value: date(s.undone_at) }, { label: "Sudah kembali ke saldo", value: rupiah(s.moved) }];
      if (open) v.changes = [{ label: "Kekurangan pasien", before: rupiah(s.amount), after: rupiah(0) }];
      v.impact = [`Bila disetujui, klinik menambah ${rupiah(amount)} ke saldo ${s.patient} sekarang juga. Uang ini tercatat sebagai biaya cabang.`,
        `Tidak ada uang yang diambil dari ${s.used_by}. Apakah klinik meminta penggantian, diputuskan terpisah. Jangan sebut nama pasien yang satu kepada yang lain.`,
        "Bila ditolak, saldo tidak berubah dan pasien tetap kurang."];
      v.link = { href: `/kasir/paket-saldo/${s.patient_id}`, label: "Buka paket dan saldo pasien" };
      return v;
    case "supplier_write_off_request":
      v.facts = [{ label: "Pemasok", value: s.supplier }, { label: "Barang yang dikembalikan", value: `${s.name}, ${amountOf(s.quantity, s.unit)}` }, { label: "Dikembalikan", value: date(s.returned_at) }];
      if (open && !s.credited) v.changes = [{ label: "Tagihan ke pemasok ini", before: rupiah(s.amount), after: rupiah(0) }];
      v.impact = s.credited ? ["Nota kredit pemasok sudah datang. Permintaan ini tidak perlu disetujui, tolak saja."]
        : [`Bila disetujui, ${rupiah(s.amount)} dicatat sebagai kerugian cabang yang mengembalikan barang.`, "Bila pemasok tetap mengirim nota kredit nanti, kerugiannya dibatalkan sebesar nota itu.",
          "Bila ditolak, tagihannya tetap ada.", ...(s.uncosted ? ["Sebagian barang belum punya harga modal, jadi nilainya bisa lebih kecil dari yang sebenarnya."] : [])];
      v.link = canSee(a.role, "retur") ? { href: `/pembelian/retur/${s.return_id}/cetak`, label: "Buka Surat Retur" } : null;
      return v;
    case "handover_settlement":
      v.facts = [{ label: "Produk", value: `${s.name}, ${qf.format(s.quantity)} unit` }, { label: "Diserahkan", value: date(s.handed_at) }, { label: "Harga modal", value: rupiah(s.cost) }];
      if (open) v.changes = [{ label: "Harga modal yang belum dicatat", before: rupiah(s.cost), after: rupiah(0) }];
      v.impact = [`Bila disetujui, ${rupiah(s.cost)} dicatat sebagai barang terbuang. Tidak ada penjualan yang dicatat.`, "Bila ditolak, produk ini tetap ada di daftar yang belum ditagih."];
      v.link = { href: "/keuangan/buku-besar/penyerahan", label: "Buka produk belum ditagih" };
      return v;
    case "letter_correction": // its content is clinical text: read on the letter only
      v.impact = [open ? "Koreksi ini hanya dapat ditolak. Bila ditolak, isi surat yang sudah ditandatangani tidak berubah."
        : a.state === "approved" ? "Isi surat sudah mengikuti koreksi ini." : "Isi surat yang sudah ditandatangani tidak berubah."];
      v.link = { href: `/templat/surat/${s.letter_id}`, label: "Buka surat" };
      return v;
  }
}
