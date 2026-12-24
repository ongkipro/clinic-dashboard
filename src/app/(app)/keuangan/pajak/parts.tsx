// The parts 0261 adds to Pajak (rulebook 95, 97): the two months a bill's VAT can fall in, bills with their own tax invoice, and the turnover of the
// book year. A database without 0261 has none of the figures, and then the part is not drawn.
import { type DataColumn, DataTable } from "../../../../components/templates/data-table";
import { Disclosure } from "../../../../components/ui/disclosure";
import type { CoretaxStatus } from "../../../../modules/accounting/coretax/coretax";
import type { RenderedContext } from "../../../../modules/org/context/context";
import Link from "next/link";
import type { BalanceVat } from "../../../../modules/tax/balance-vat";
import type { TaxProfile } from "../../../../modules/tax/tax";
import { BalanceVatForm, MarkForm, TurnoverForm, UnmarkForm } from "./forms";
import { dayLabel, masa, rp } from "./labels";

const panel = "grid min-w-0 content-start gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm min-[700px]:p-6";
const h2 = "m-0 text-base font-semibold text-foreground";
const muted = "m-0 max-w-[65ch] text-sm text-muted-foreground [overflow-wrap:anywhere]";
const row = "flex min-w-0 flex-wrap justify-between gap-x-3";

export function MonthsPanel({ s }: { s: CoretaxStatus }) {
  if (!s.months || (s.months.billed === 0 && s.months.recorded === 0)) return null;
  const m = s.months;
  return (
    <section aria-label="PPN menurut tagihan dan uang masuk" className={panel}>
      <h2 className={h2}>PPN menurut tagihan dan uang masuk</h2>
      <dl className="m-0 grid min-w-0 gap-1.5">
        <div className={row}><dt>{`Tagihan terbit ${masa(s.period)}`}</dt><dd className="m-0 ml-auto tabular-nums">{rp(m.billed)}</dd></div>
        <div className={row}><dt>{`Uang diterima atau layanan diserahkan ${masa(s.period)}`}</dt><dd className="m-0 ml-auto tabular-nums">{rp(m.recorded)}</dd></div>
        <div className={`${row} border-t border-border pt-2 font-semibold`}><dt>Selisih</dt><dd className="m-0 ml-auto tabular-nums">{rp(m.difference)}</dd></div>
      </dl>
      <p className={muted}>{s.basis === "billed"
        ? "Masa ini sudah diekspor menurut bulan tagihan terbit, jadi berkasnya tetap memakai cara itu. Masa berikutnya memakai bulan uang diterima atau layanan diserahkan."
        : "Berkas Coretax dan buku memakai bulan uang diterima atau layanan diserahkan, mana yang lebih dulu. Angka menurut tagihan hanya pembanding."}</p>
    </section>
  );
}

type Pending = BalanceVat["pending"][number];
const wib = (iso: string) => dayLabel(new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }));
const HOW: Record<string, string> = { use: "Bayar tagihan bebas PPN", to_package_restore: "Paket dibuka lagi", opening_reversal: "Saldo awal dibatalkan", dp_correction_undo: "Koreksi DP dibatalkan" };
/** T8 (0339): VAT that stays paid while the value is on a patient's balance, and the uses for something exempt that finance decides. A PKP only. */
export function BalanceVatPanel({ b, pkp, ctx }: { b: BalanceVat; pkp: boolean; ctx: RenderedContext }) {
  if (!pkp && b.vat === 0 && b.pending.length === 0) return null;
  const columns: [DataColumn<Pending>, ...DataColumn<Pending>[]] = [
    { id: "tanggal", label: "Tanggal", cell: (p) => <span className="grid"><span>{wib(p.at)}</span><span className="text-xs text-muted-foreground">{[p.bill, p.branch].filter(Boolean).join(" · ")}</span></span> },
    { id: "dari", label: "Dipakai untuk", cell: (p) => HOW[p.kind] ?? "Lainnya" },
    { id: "nilai", label: "Nilai saldo", numeric: true, cell: (p) => rp(p.value) },
    { id: "ppn", label: "PPN", numeric: true, cell: (p) => rp(p.vat) },
    ...(b.can_decide ? [{ id: "aksi", label: "Tindakan", cell: (p: Pending) => <BalanceVatForm ctx={ctx} id={p.id} amount={rp(p.vat)} /> }] : []),
  ];
  return (
    <section id="ppn-saldo" aria-label="PPN pada saldo pasien" className={panel}>
      <h2 className={h2}>PPN pada saldo pasien</h2>
      {b.on || b.vat > 0 ? (
        <dl className="m-0 grid min-w-0 gap-1.5">
          <div className={row}><dt>Saldo yang PPN-nya sudah dibayar</dt><dd className="m-0 ml-auto tabular-nums">{rp(b.value)}</dd></div>
          <div className={`${row} font-semibold`}><dt>PPN di dalamnya</dt><dd className="m-0 ml-auto tabular-nums">{rp(b.vat)}</dd></div>
        </dl>
      ) : null}
      {b.on ? <p className={muted}>PPN turun hanya saat uang benar-benar dibayarkan ke pasien.</p>
        : <p className={muted}>Sekarang PPN langsung turun saat nilai paket atau DP pindah ke saldo. Cara yang lebih aman menunggu ditandatangani di <Link href="/kepatuhan/balance_vat_rule" className="font-medium text-primary underline underline-offset-2">Kepatuhan</Link>.</p>}
      {b.pending.length > 0 && (
        <>
          <h3 className="m-0 text-sm font-semibold">Menunggu keputusan Keuangan</h3>
          <p className={muted}>Saldo ini dipakai untuk yang bebas PPN. Tidak ada yang diturunkan otomatis.</p>
          <DataTable caption="PPN saldo yang menunggu keputusan" columns={columns} rows={b.pending} rowKey={(p) => p.id} />
        </>
      )}
      {b.decided.length > 0 && (
        <Disclosure summary="Keputusan sebelumnya">
          <ul className="m-0 grid list-none gap-2 p-0">{b.decided.map((d) => <li key={d.id} className="[overflow-wrap:anywhere]">{`${wib(d.at)} · ${rp(d.vat)} · ${d.decision === "lowered" ? "PPN diturunkan" : "Dicatat biaya"} · ${d.by}. ${d.reason}`}</li>)}</ul>
        </Disclosure>
      )}
    </section>
  );
}

type Doc = NonNullable<CoretaxStatus["own_documents"]>[number];
export function OwnDocuments({ s, ctx, today }: { s: CoretaxStatus; ctx: RenderedContext; today: string }) {
  const docs = s.own_documents ?? [];
  if (docs.length === 0 && !s.can_mark) return null;
  const columns: [DataColumn<Doc>, ...DataColumn<Doc>[]] = [
    { id: "tagihan", label: "Tagihan", cell: (d) => d.invoice },
    { id: "faktur", label: "Faktur pajak", cell: (d) => `${d.number} · ${dayLabel(d.issued_on)}` },
    { id: "ppn", label: "PPN", numeric: true, cell: (d) => rp(d.vat) },
    ...(s.can_mark ? [{ id: "aksi", label: "Tindakan", cell: (d: Doc) => <UnmarkForm ctx={ctx} id={d.id} invoice={d.invoice} /> }] : []),
  ];
  return (
    <section aria-label="Tagihan dengan faktur pajak sendiri" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      <h2 className={h2}>Tagihan dengan faktur pajak sendiri</h2>
      <p className={muted}>Tagihan yang fakturnya sudah dibuat sendiri di Coretax tidak ikut berkas digunggung.</p>
      {docs.length > 0 && <DataTable caption="Tagihan dengan faktur pajak sendiri" columns={columns} rows={docs} rowKey={(d) => d.id} />}
      {s.can_mark && <Disclosure summary="Catat faktur pajak"><MarkForm ctx={ctx} today={today} /></Disclosure>}
    </section>
  );
}

export function BookYear({ p, ctx }: { p: TaxProfile; ctx: RenderedContext }) {
  if (p.book_year === undefined || p.turnover_year === undefined || p.is_pkp) return null;
  const o = p.turnover_opening;
  return (
    <section aria-label={`Omzet tahun ${p.book_year}`} className={panel}>
      <h2 className={h2}>{`Omzet tahun ${p.book_year}: ${rp(Number(p.turnover_year))}`}</h2>
      {o && Number(o.amount) > 0 && <p className={muted}>{`Termasuk ${rp(Number(o.amount))} dari sebelum memakai aplikasi${o.by ? `, dicatat ${o.by}` : ""}. Sumber: ${o.source}`}</p>}
      {!o && p.data_since && <p className={muted}>{`Hanya tagihan sejak ${dayLabel(p.data_since)} yang ada di aplikasi. Omzet sebelum itu belum termasuk.`}</p>}
      {p.year_over && <p className="m-0 max-w-[65ch]" role="status">{`Sudah lewat Rp4,8 miliar. Daftarkan klinik sebagai PKP paling lambat akhir Desember ${p.book_year}, dan pungut PPN mulai Januari ${p.book_year + 1}. Penanggung jawab pajak klinik mendaftarkan di Coretax.`}</p>}
      {p.can_add_turnover && (
        <Disclosure summary={o ? "Ubah omzet sebelum aplikasi" : "Tambah omzet sebelum aplikasi"}><TurnoverForm ctx={ctx} year={p.book_year} amount={o ? Number(o.amount) : null} /></Disclosure>
      )}
    </section>
  );
}
