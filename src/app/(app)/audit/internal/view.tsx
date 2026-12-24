// Presentational view for /audit/internal (UX-53, PR-63, PR-72; zero patient identity): the counts, then a list per kind that has rows, each
// row with a link to its subject, then one line of kinds with none and one line of what the page cannot show yet.
import { ScanSearch } from "lucide-react";
import type { ReactNode } from "react";
import { UnavailableLine } from "../../../../components/dashboard/section-card";
import type { DataColumn } from "../../../../components/templates/data-table";
import { type AppliedFilter, FILTER_FORM, FilterFields } from "../../../../components/templates/list-toolbar";
import { FormSection } from "../../../../components/templates/form-page";
import { ItemCell, PersonCell } from "../../../../components/templates/person";
import { TableOrRows } from "../../../../components/templates/rows";
import { KpiRow, ListPage, Row } from "../../../../components/templates/templates";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { splitName } from "../../../../components/shell/sidebar";
import { FormDateRangePicker } from "../../../../components/ui/form-date";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { PlainRow } from "../../keuangan/plain-row";
import { type AuditInternalData, READ_LIMIT } from "./data";
import {
  AUDIT_INTERNAL_TITLE,
  DISCOUNT_STATE_LABELS,
  formatDateTime,
  formatDay,
  REFUND_STATE_LABELS,
  refundTo,
  roleLabel,
  rp,
  STOCK_COUNT_DAYS,
  STOCK_COUNT_WINDOW_NOTE,
  UNAVAILABLE,
} from "./labels";

const muted = "m-0 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]";
const field = "grid min-w-0 content-start gap-1.5 text-sm font-medium";

type Discount = AuditInternalData["manualDiscounts"][number];
type Void = AuditInternalData["voids"][number];
type Refund = AuditInternalData["refunds"][number];
type WriteOff = AuditInternalData["writeOffs"][number];
type Stock = AuditInternalData["stockVariances"][number];
type Cash = AuditInternalData["cashVariances"][number];
type Columns<R> = [DataColumn<R>, ...DataColumn<R>[]];

// The subject's own page. Both readers of this page (AUDIT_INTERNAL_ROLES) may open each of them; tests/reporting/nav-routes.test.ts holds that.
const invoiceHref = (id: string) => `/kasir/${id}`;
const refundHref = (id: string) => `/piutang/refund/${id}`;
const countHref = (id: string) => `/stok/opname/${id}`;
const shiftHref = (id: string) => `/kasir/tutup/${id}`;
const At = ({ iso }: { iso: string }) => <time dateTime={iso} className="whitespace-nowrap tabular-nums">{formatDateTime(iso)}</time>;

const discountValue = (d: Discount) => rp(d.discount > 0 ? d.discount : (d.requested ?? 0));
type Who = { name: string; role: string };
const person = (p: Who) => `${splitName(p.name, roleLabel(p.role))[0]} (${roleLabel(p.role)})`;
const Person = ({ p }: { p: Who }) => <PersonCell name={p.name} role={roleLabel(p.role)} detail={roleLabel(p.role)} />;
const discountState = (d: Discount) => DISCOUNT_STATE_LABELS[d.state] ?? "Status lain";
const refundState = (r: Refund) => REFUND_STATE_LABELS[r.state] ?? "Status lain";
const writeOffBy = (w: WriteOff) => (w.ownerSelf ? "Diputuskan Owner" : "Lewat persetujuan");
const stockDifference = (s: Stock) => `${s.difference < 0 ? "Kurang" : "Lebih"} ${Math.abs(s.difference)} ${s.unit}`;
const cashDifference = (c: Cash) => `${c.difference < 0 ? "Kurang" : "Lebih"} ${rp(Math.abs(c.difference))}`;
const cashCount = (c: Cash) => `Hitungan ke-${c.seq}`;

const DISCOUNTS: Columns<Discount> = [
  { id: "tagihan", label: "Tagihan", cell: (d) => <ItemCell name={d.invoice_number ?? "Tanpa nomor"} href={invoiceHref(d.invoice_id)} /> },
  { id: "waktu", label: "Waktu", cell: (d) => <At iso={d.issued_at} /> },
  { id: "cabang", label: "Cabang", cell: (d) => d.branch.name },
  { id: "pemohon", label: "Pemohon", cell: (d) => <Person p={d.requester} /> },
  { id: "penyetuju", label: "Penyetuju", cell: (d) => (d.approver ? <Person p={d.approver} /> : "Tidak ada") },
  { id: "alasan", label: "Alasan", cell: (d) => d.reason_text ?? "Belum tercatat" }, // P06
  { id: "status", label: "Status", cell: discountState },
  { id: "diskon", label: "Diskon", numeric: true, cell: discountValue },
];
const VOIDS: Columns<Void> = [
  { id: "tagihan", label: "Tagihan", cell: (v) => <ItemCell name={v.number ?? "Tanpa nomor"} href={invoiceHref(v.id)} /> },
  { id: "waktu", label: "Waktu batal", cell: (v) => <At iso={v.voidedAt} /> },
  { id: "cabang", label: "Cabang", cell: (v) => v.branchName },
  { id: "peran", label: "Diterbitkan oleh", cell: (v) => roleLabel(v.issuedAs) },
  { id: "nilai", label: "Nilai", numeric: true, cell: (v) => rp(v.total) },
];
const REFUNDS: Columns<Refund> = [
  { id: "refund", label: "Refund ke", cell: (r) => <ItemCell name={r.payout ? `${refundTo(r)}, dari saldo` : refundTo(r)} href={refundHref(r.id)} code={<span className="sr-only">{`Refund, ${formatDateTime(r.paidAt ?? r.requestedAt)}`}</span>} /> },
  { id: "waktu", label: "Waktu", cell: (r) => <At iso={r.paidAt ?? r.requestedAt} /> },
  { id: "cabang", label: "Cabang", cell: (r) => r.branchName },
  { id: "peran", label: "Peran", cell: (r) => roleLabel(r.paidAs ?? r.requestedAs) },
  { id: "status", label: "Status", cell: refundState },
  { id: "nilai", label: "Nilai", numeric: true, cell: (r) => rp(r.amount) },
];
const WRITE_OFFS: Columns<WriteOff> = [
  { id: "waktu", label: "Waktu", cell: (w) => <At iso={w.createdAt} /> },
  { id: "cabang", label: "Cabang", cell: (w) => w.branchName },
  { id: "keputusan", label: "Keputusan", cell: writeOffBy },
  { id: "nilai", label: "Nilai", numeric: true, cell: (w) => rp(w.amount) },
];
const STOCK: Columns<Stock> = [
  { id: "item", label: "Item", cell: (s) => <ItemCell name={s.itemName} href={countHref(s.countId)} badge={s.cancelled ? <StatusBadge tone="locked">Dibatalkan</StatusBadge> : undefined} /> },
  { id: "batch", label: "Batch", cell: (s) => s.batchNo },
  { id: "waktu", label: "Waktu hitung", cell: (s) => <At iso={s.countedAt} /> },
  { id: "cabang", label: "Cabang", cell: (s) => s.branchName },
  { id: "sistem", label: "Angka sistem", numeric: true, cell: (s) => s.systemQty },
  { id: "hitung", label: "Hasil hitung", numeric: true, cell: (s) => s.countedQty },
  { id: "selisih", label: "Selisih", numeric: true, cell: stockDifference },
];
const CASH: Columns<Cash> = [
  { id: "shift", label: "Shift", cell: (c) => <ItemCell name={cashCount(c)} href={shiftHref(c.shiftId)} code={<span className="sr-only">{`${c.branchName}, ${formatDateTime(c.countedAt)}`}</span>} /> },
  { id: "waktu", label: "Waktu hitung", cell: (c) => <At iso={c.countedAt} /> },
  { id: "cabang", label: "Cabang", cell: (c) => c.branchName },
  { id: "peran", label: "Dihitung oleh", cell: (c) => <span className="grid"><span>{roleLabel(c.countedAs)}</span>{c.replaced ? <span className={muted}>Sudah dihitung ulang</span> : c.escalated && <span className={muted}>Diteruskan ke Owner</span>}</span> },
  { id: "seharusnya", label: "Seharusnya", numeric: true, cell: (c) => rp(c.expectedCash) },
  { id: "hitung", label: "Hasil hitung", numeric: true, cell: (c) => rp(c.countedCash) },
  { id: "selisih", label: "Selisih", numeric: true, cell: cashDifference },
];

const amount = (text: string) => <span className="text-sm font-medium tabular-nums">{text}</span>;
const facts = (...parts: (string | false | null)[]) => parts.filter(Boolean).join(" · ");

// The readers of voids, refunds, write-offs and cash counts stop at READ_LIMIT rows; the amounts are summed in SQL over all of them.
const cut = (rows: unknown[]) => rows.length >= READ_LIMIT;
const count = (...lists: unknown[][]) => {
  const n = lists.reduce((sum, l) => sum + l.length, 0);
  return lists.some(cut) ? `${n} atau lebih` : String(n);
};

function Kind({ id, title, note, limited, children }: { id: string; title: string; note?: string; limited?: boolean; children: ReactNode }) {
  return (
    <FormSection id={id} title={title} description={note} stacked>
      {children}
      {limited && <p className={muted}>{`Daftar ini memuat paling banyak ${READ_LIMIT} yang terbaru. Nilai di bagian atas halaman tetap lengkap.`}</p>}
    </FormSection>
  );
}

export function AuditInternalView({ data, today, header = "" }: { data: AuditInternalData; today: string; header?: string }) {
  const picked = data.branchId && data.branchId !== header ? data.branchId : undefined; // chosen here, not in the header
  // This month to today is what the page opens with, so it is no applied filter.
  const month = data.from === `${today.slice(0, 8)}01` && data.to === today;
  const applied: AppliedFilter[] = [];
  if (!month) applied.push({ label: `Periode: ${formatDay(data.from)} – ${formatDay(data.to)}`, clearHref: picked ? `/audit/internal?cabang=${picked}` : "/audit/internal" });

  // stock_count_list looks back 60 days: for an older period "none" is said of those days only.
  const stockCut = Date.parse(today) - Date.parse(data.from) >= STOCK_COUNT_DAYS * 86_400_000;
  const none = [
    { label: "diskon manual", rows: data.manualDiscounts },
    { label: "tagihan batal", rows: data.voids },
    { label: "refund", rows: data.refunds },
    { label: "hapus buku piutang", rows: data.writeOffs },
    { label: stockCut ? `selisih hitung stok (hanya ${STOCK_COUNT_DAYS} hari terakhir yang diperiksa)` : "selisih hitung stok", rows: data.stockVariances },
    { label: "selisih kas", rows: data.cashVariances },
  ].filter((k) => k.rows.length === 0).map((k) => k.label);

  return (
    <ListPage
      as="section"
      title={AUDIT_INTERNAL_TITLE}
      secondary={[{ label: "Aktivitas Mencurigakan", href: "/audit/internal/aktivitas", icon: <ScanSearch aria-hidden="true" /> }]}
      subtitle="Diskon, tagihan batal, refund, hapus buku, dan selisih stok dan kas."
      state={{ kind: "rows" }}
      branch={<BranchSelect all={header === ""} ctx={{ b: header }} branches={data.branches} active={data.branchId ?? ""} path="/audit/internal" keep={month ? {} : { dari: data.from, sampai: data.to }} />}
      toolbar={
        <form method="get" action="/audit/internal" aria-label="Filter periode audit internal" className={FILTER_FORM}>
          {picked && <input type="hidden" name="cabang" value={picked} />}
          <FilterFields applied={applied} resetHref="/audit/internal">
            <label className={field}>
              Periode
              <FormDateRangePicker defaultFrom={data.from} defaultTo={data.to} max={today} />
            </label>
          </FilterFields>
          {month && <p className="m-0 text-sm text-muted-foreground">{`${formatDay(data.from)} – ${formatDay(data.to)}`}</p>}
        </form>
      }
    >
      <KpiRow
        items={[
          // One basis-line type: the amount (the period is in the toolbar).
          { label: "Diskon manual", value: String(data.manualDiscounts.length), basis: `Nilai ${rp(data.totals.manualDiscountTotal)}` },
          { label: "Tagihan batal", value: count(data.voids), basis: `Nilai ${rp(data.totals.voidTotal)}` },
          { label: "Refund & hapus buku", value: count(data.refunds, data.writeOffs), basis: `Refund dibayar ${rp(data.totals.paidRefundTotal)}${data.totals.payoutTotal ? ` · saldo dicairkan ${rp(data.totals.payoutTotal)}` : ""} · hapus buku ${rp(data.totals.writeOffTotal)}` },
          { label: "Selisih stok & kas", value: count(data.stockVariances.filter((s) => !s.cancelled), data.cashVariances.filter((c) => !c.replaced)), basis: `Selisih kas ${rp(data.totals.cashVarianceTotal)} · ${STOCK_COUNT_WINDOW_NOTE.toLowerCase()}` },
        ]}
      />

      {data.manualDiscounts.length > 0 && (
        <Kind id="diskon-manual" title="Diskon manual" note={data.manualDiscounts.some((d) => !(d.discount > 0) || d.invoice_state !== "issued") ? "Termasuk yang ditolak, belum disetujui atau pada tagihan batal. Nilai di bagian atas hanya dari diskon yang berlaku." : undefined}>
          <TableOrRows wide label="Diskon manual" columns={DISCOUNTS} rows={data.manualDiscounts} rowKey={(d) => d.line_id} row={(d) => (
            <Row key={d.line_id} href={invoiceHref(d.invoice_id)} title={d.invoice_number ?? "Tanpa nomor"} trailing={amount(discountValue(d))}
              subtitle={facts(discountState(d), formatDateTime(d.issued_at), d.branch.name, `Pemohon ${person(d.requester)}`, d.approver && `Penyetuju ${person(d.approver)}`, d.reason_text)} />
          )} />
        </Kind>
      )}
      {data.voids.length > 0 && (
        <Kind id="void" title="Tagihan batal" limited={cut(data.voids)}>
          <TableOrRows label="Tagihan batal" columns={VOIDS} rows={data.voids} rowKey={(v) => v.id} row={(v) => (
            <Row key={v.id} href={invoiceHref(v.id)} title={v.number ?? "Tanpa nomor"} trailing={amount(rp(v.total))}
              subtitle={facts(`Batal ${formatDateTime(v.voidedAt)}`, v.branchName, `Diterbitkan oleh ${roleLabel(v.issuedAs)}`)} />
          )} />
        </Kind>
      )}
      {data.refunds.length > 0 && (
        <Kind id="refund" title="Refund" note={data.refunds.some((r) => r.state !== "paid") ? "Termasuk yang ditolak atau belum dibayar. Nilai di bagian atas hanya dari refund yang sudah dibayar." : undefined} limited={cut(data.refunds)}>
          <TableOrRows label="Refund" columns={REFUNDS} rows={data.refunds} rowKey={(r) => r.id} row={(r) => (
            <Row key={r.id} href={refundHref(r.id)} title={`${r.payout ? "Pencairan saldo" : "Refund"}, ${refundTo(r).toLowerCase()}`} trailing={amount(rp(r.amount))}
              subtitle={facts(refundState(r), formatDateTime(r.paidAt ?? r.requestedAt), r.branchName, roleLabel(r.paidAs ?? r.requestedAs))} />
          )} />
        </Kind>
      )}
      {data.writeOffs.length > 0 && (
        <Kind id="writeoff" title="Hapus buku piutang" limited={cut(data.writeOffs)}>
          <TableOrRows label="Hapus buku piutang" columns={WRITE_OFFS} rows={data.writeOffs} rowKey={(w) => w.id} row={(w) => (
            <PlainRow key={w.id} title={w.branchName} trailing={rp(w.amount)} subtitle={facts(formatDateTime(w.createdAt), writeOffBy(w))} />
          )} />
        </Kind>
      )}
      {data.stockVariances.length > 0 && (
        <Kind id="selisih-stok" title="Selisih hitung stok" note={data.stockVariances.some((s) => s.cancelled) ? `${STOCK_COUNT_WINDOW_NOTE}. Hitungan yang dibatalkan ikut tampil, tetapi tidak dihitung di bagian atas.` : STOCK_COUNT_WINDOW_NOTE}>
          <TableOrRows wide label="Selisih hitung stok" columns={STOCK} rows={data.stockVariances} rowKey={(s) => `${s.countId}-${s.batchNo}-${s.itemName}`} row={(s) => (
            <Row key={`${s.countId}-${s.batchNo}-${s.itemName}`} href={countHref(s.countId)} title={`${s.itemName}, batch ${s.batchNo}`} trailing={amount(stockDifference(s))}
              subtitle={facts(s.cancelled && "Dibatalkan", formatDateTime(s.countedAt), s.branchName, `Angka sistem ${s.systemQty}, hasil hitung ${s.countedQty} ${s.unit}`)} />
          )} />
        </Kind>
      )}
      {data.cashVariances.length > 0 && (
        <Kind id="selisih-kas" title="Selisih kas shift" note={data.cashVariances.some((c) => c.seq > 1 || c.replaced) ? "Kas satu shift bisa dihitung lebih dari sekali. Semua hitungan yang selisih tampil di sini. Hitungan yang sudah dihitung ulang tidak ikut dijumlahkan." : undefined} limited={cut(data.cashVariances)}>
          <TableOrRows wide label="Selisih kas shift" columns={CASH} rows={data.cashVariances} rowKey={(c) => c.id} row={(c) => (
            <Row key={c.id} href={shiftHref(c.shiftId)} title={`${c.branchName}, ${cashCount(c).toLowerCase()}`} trailing={amount(cashDifference(c))}
              subtitle={facts(formatDateTime(c.countedAt), `Seharusnya ${rp(c.expectedCash)}, hasil hitung ${rp(c.countedCash)}`, roleLabel(c.countedAs), c.replaced ? "Sudah dihitung ulang" : c.escalated && "Diteruskan ke Owner")} />
          )} />
        </Kind>
      )}

      {none.length > 0 && (
        <p role="status" className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {none.length === 6 && !stockCut ? "Tidak ada transaksi yang perlu dicek pada periode ini." : `Tidak ada pada periode ini: ${none.join(", ")}.`}
        </p>
      )}
      <UnavailableLine items={UNAVAILABLE} />
    </ListPage>
  );
}
