// One journal entry (AU-money-3, 0559): its lines, the document behind it, its counter entry, and Balik Jurnal for finance on a manual
// journal that is wrong. Readers: owner, finance, auditor. No patient is named: the document's own page decides who reads that.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import type { DataColumn } from "../../../../../../components/templates/data-table";
import { ItemCell } from "../../../../../../components/templates/person";
import { TableOrRows } from "../../../../../../components/templates/rows";
import { DetailPage, ListPage, Row } from "../../../../../../components/templates/templates";
import { LoadingList, SuccessNotice } from "../../../../../../components/ui/states";
import type { JournalLine } from "../../../../../../modules/accounting/ledger/ledger";
import { loadEntry, type Search, today } from "../../data";
import { ReverseJournalForm } from "../../forms";
import { account, accountHref, day, documentOf, entryHref, eventLabel, KIND, month, reversalDay, rp } from "../../labels";

export const metadata: Metadata = { title: "Jurnal" };
const BACK = { label: "Jurnal & Buku Besar", href: "/keuangan/buku-besar" };
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const link = "font-medium text-primary underline-offset-2 hover:underline";
const dl = "m-0 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14em),1fr))] gap-x-6 gap-y-3";
const lastDay = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10);

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  await connection();
  const { id } = await params;
  const sp = await searchParams;
  const x = await loadEntry(id);
  if (x.kind === "redirect") redirect(x.to);
  if (x.kind === "forbidden") return <ListPage as="section" title="Jurnal" state={{ kind: "permission", object: "jurnal dan buku besar", page: "/keuangan/buku-besar", role: x.role }} />;
  if (x.kind !== "ok") notFound();
  const { entry: e, status } = x;
  const d = documentOf(e.document, x.role);
  const t = today();
  const total = e.lines.reduce((s, l) => s + l.debit, 0);
  const branch = (b: string | null) => (b ? x.branches.find((q) => q.id === b)?.name ?? "Cabang" : "Tanpa cabang");
  // the account opens on the month this entry is booked in, and on the line's branch while the header has one, so the entry is among its lines
  const end = lastDay(e.period);
  const open = (l: JournalLine) => accountHref(l.account, { from: `${e.period}-01`, to: end > t && `${e.period}-01` <= t ? t : end, branch: x.ctx.b ? l.branch_id : null });
  const facts: [string, React.ReactNode][] = [
    ["Tanggal transaksi", day(e.business_date)], ["Masuk periode", month(e.period)], ["Jenis", KIND[e.reverses_entry_id ? "reversal" : e.kind]],
    ["Dokumen", !d ? "Tidak ada" : d.href ? <Link href={d.href} prefetch={false} className={link}>{d.text}</Link> : d.text],
    ...(e.posted_by ? [["Dicatat oleh", e.posted_by] as [string, React.ReactNode]] : []), ...(e.memo ? [["Keterangan", e.memo] as [string, React.ReactNode]] : []),
    ...(e.reverses_entry_id ? [["Membalik", <Link key="asal" href={entryHref(e.reverses_entry_id)} prefetch={false} className={link}>Buka jurnal asalnya</Link>] as [string, React.ReactNode]] : []),
  ];
  type Line = JournalLine & { at: number }; // two lines of one entry may be alike
  const lines: Line[] = e.lines.map((l, at) => ({ ...l, at }));
  const columns: [DataColumn<Line>, ...DataColumn<Line>[]] = [
    { id: "akun", label: "Akun", cell: (l) => <ItemCell name={account(l.label)} href={open(l)} /> },
    { id: "cabang", label: "Cabang", cell: (l) => branch(l.branch_id) },
    { id: "debit", label: "Debit", numeric: true, cell: (l) => (l.debit ? rp(l.debit) : "-"), total: rp(total) },
    { id: "kredit", label: "Kredit", numeric: true, cell: (l) => (l.credit ? rp(l.credit) : "-"), total: rp(e.lines.reduce((s, l) => s + l.credit, 0)) },
  ];
  const finance = x.role === "finance";
  const side = e.reversed_by ? (
    <p className="m-0 text-sm [overflow-wrap:anywhere]">{`Jurnal ini dibalik pada ${day(e.reversed_on!)}, jadi pengaruhnya nol. `}<Link href={entryHref(e.reversed_by)} prefetch={false} className={link}>Buka jurnal pembalik</Link></p>
  ) : finance && e.reversible ? (
    <div className="grid min-w-0 gap-3">
      <p className={muted}>{e.opening ? `Untuk koreksi saldo awal yang salah. Pembaliknya berdiri di ${day(e.business_date)}, hari pertama buku resmi.` : "Untuk jurnal yang salah. Setelah dibalik, catat jurnal yang benar di Jurnal Manual."}</p>
      <ReverseJournalForm ctx={x.ctx} entry={e.id} title={`${eventLabel(e.event)} ${rp(total)}`} day={e.opening ? e.business_date : reversalDay(e, status.locked_periods, t)} min={e.business_date} today={e.business_date > t ? e.business_date : t} fixed={e.opening} />
    </div>
  ) : null;
  return (
    <DetailPage as="section" back={BACK} title={`${eventLabel(e.event)} · ${rp(total)}`} subtitle={day(e.booked_on)}
      status={e.reversed_by ? { tone: "neutral", label: "Sudah dibalik" } : e.official === false && status.activated ? { tone: "warning", label: "Pratinjau" } : undefined}
      sections={[
        { id: "rincian", label: "Rincian", content: (
          <div className="grid min-w-0 gap-3">
            {sp.baru === "1" && e.reverses_entry_id && <SuccessNotice message="Jurnal dibalik. Ini jurnal pembaliknya." />}
            <dl className={dl}>{facts.map(([k, v]) => <div key={k} className="grid min-w-0 content-start gap-0.5"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{v}</dd></div>)}</dl>
          </div>
        ) },
        { id: "baris", label: "Baris jurnal", table: true, content: (
          <TableOrRows label="Baris jurnal" columns={columns} rows={lines} rowKey={(l) => String(l.at)} row={(l) => (
            <Row key={l.at} href={open(l)} title={account(l.label)} subtitle={branch(l.branch_id)} trailing={<span className="text-sm font-medium tabular-nums">{l.debit ? `Debit ${rp(l.debit)}` : `Kredit ${rp(l.credit)}`}</span>} />
          )} />
        ) },
        ...(side ? [{ id: "balik", label: e.reversed_by ? "Jurnal pembalik" : "Balik jurnal", side: true, content: side }] : []),
      ]} />
  );
}

export default function EntryPage(props: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={4} record />}><Body {...props} /></Suspense></main>;
}
