// Saldo Bank (P13, owner question 23): once a month finance types the closing balance of each account; the page puts the total beside the bank account of the
// books and says what can explain a difference. Nothing is read from a bank and nothing is booked from here.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import type { DataColumn } from "../../../../../components/templates/data-table";
import { FILTER_FORM } from "../../../../../components/templates/list-toolbar";
import { ItemCell } from "../../../../../components/templates/person";
import { TableOrRows } from "../../../../../components/templates/rows";
import { ListPage } from "../../../../../components/templates/templates";
import { buttonVariants } from "../../../../../components/ui/button";
import { FormMonthPicker } from "../../../../../components/ui/form-month";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { mayOpen } from "../../../../../lib/may-open";
import type { BankCompare } from "../../../../../modules/accounting/cash/bank";
import { Figures } from "../../figures";
import { instant, rp } from "../../kewajiban/labels";
import { loadBank, READERS } from "./data";
import { AccountSheet, BalanceSheet, CloseAccount } from "./forms";

export const metadata: Metadata = { title: "Saldo Bank" };
const TITLE = "Saldo Bank";
const SUBTITLE = "Rekening koran disandingkan dengan buku besar.";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const link = "font-medium text-primary underline underline-offset-2";
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
type Account = BankCompare["accounts"][number];
const monthName = (m: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
const signed = (n: number) => (n === 0 ? rp(0) : `${n < 0 ? "−" : "+"}${rp(Math.abs(n))}`);

async function Body({ searchParams }: Props) {
  const bulan = (await searchParams).bulan;
  const r = await loadBank(typeof bulan === "string" ? bulan : undefined);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "saldo bank", page: "/keuangan/rekon/bank", roles: [...READERS] as Role[], role: r.role }} />;
  const { d, ctx } = r;
  const name = monthName(d.month);
  const writes = d.role === "finance";
  const missing = d.accounts.filter((a) => a.balance === null).length;
  const edit = (a: Account) => writes && ( // a closed account is listed only for a month it was still open in, and that balance can be typed
    <span className="flex flex-wrap items-center gap-2"><BalanceSheet ctx={ctx} account={a.id} name={a.name} month={d.month} monthName={name} again={a.balance !== null} />{!a.closed && <CloseAccount ctx={ctx} account={a.id} name={a.name} />}</span>
  );
  const detail = (a: Account) => [`•••• ${a.last4}`, a.recorded_at && `diisi ${instant(a.recorded_at)}${a.by ? ` oleh ${a.by}` : ""}`, a.versions > 1 && "pernah diubah", a.note].filter(Boolean).join(" · ");
  const columns: [DataColumn<Account>, ...DataColumn<Account>[]] = [
    { id: "rekening", label: "Rekening", fill: true, cell: (a) => <ItemCell name={a.name} code={detail(a)} /> },
    { id: "status", label: "Status", cell: (a) => (a.closed ? <StatusBadge tone="locked">Ditutup</StatusBadge> : a.balance === null ? <StatusBadge tone="warning">Belum diisi</StatusBadge> : <StatusBadge tone="success">Terisi</StatusBadge>) },
    { id: "saldo", label: "Saldo akhir", numeric: true, cell: (a) => (a.balance === null ? "Belum diisi" : <span className="font-medium">{rp(a.balance)}</span>), off: (a) => a.balance === null },
    ...(writes ? [{ id: "aksi", label: "Aksi", cell: (a: Account) => edit(a) || null }] : []),
  ];
  const wait = d.accounts.length === 0 ? "Belum ada rekening" : `${missing} rekening belum diisi`;
  const why: [string, string][] = [
    ...(d.gateway !== 0 ? [["QRIS dan EDC yang belum cair pada akhir bulan", rp(d.gateway)] as [string, string]] : []),
    ...(d.transit !== 0 ? [["Uang kasir yang belum ada slip setorannya", rp(d.transit)] as [string, string]] : []),
    ...(d.waiting > 0 ? [["Transaksi yang belum masuk buku besar", `${d.waiting} transaksi`] as [string, string]] : []),
  ];
  return (
    <ListPage as="section" title={TITLE} subtitle={`${name}. ${SUBTITLE}`} state={{ kind: "rows" }} actionSlot={writes && <AccountSheet ctx={ctx} first={d.accounts.length === 0} />}
      toolbar={(
        <form method="get" action="/keuangan/rekon/bank" aria-label="Pilih bulan" className={FILTER_FORM}>
          <label className="w-48 max-w-full"><span className="sr-only">Bulan</span><FormMonthPicker key={d.month} name="bulan" defaultValue={d.month} max={r.last} /></label>
          <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>Terapkan</button>
        </form>
      )}>
      <Figures items={[
        { id: "bank", label: "Menurut rekening koran", value: d.typed === null ? "Belum lengkap" : rp(d.typed), note: d.typed === null ? wait : d.typed_change === null ? `Akhir ${name}` : `${signed(d.typed_change)} dari bulan sebelumnya` },
        { id: "buku", label: "Menurut buku besar", value: d.book === null ? "Belum ada" : rp(d.book), note: d.book === null ? "Buku resmi dimulai setelah bulan ini" : d.book_change === null ? `Akhir ${name}` : `${signed(d.book_change)} dari bulan sebelumnya` },
        { id: "selisih", label: "Selisih", value: d.difference === null ? "Belum ada" : signed(d.difference), note: d.difference === 0 ? "Cocok" : d.difference === null ? "Tampil setelah semua saldo terisi" : "Rekening koran dikurangi buku besar" },
      ]} />
      {!d.official && <p role="status" className={muted}>Buku resmi belum dimulai untuk bulan ini, jadi saldo bank dari sebelum memakai aplikasi belum ikut. Bandingkan perubahan per bulannya dulu.</p>}
      {d.accounts.length === 0
        ? <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">{writes ? "Belum ada rekening. Tambahkan rekening bank klinik dulu." : "Keuangan belum menambahkan rekening bank."}</p>
        : <TableOrRows label="Rekening bank" columns={columns} rows={d.accounts} rowKey={(a) => a.id} row={(a) => (
          <li key={a.id} className="grid min-w-0 gap-2 px-4 py-3">
            <span className="flex min-w-0 flex-wrap justify-between gap-x-3 text-sm font-medium"><span className="[overflow-wrap:anywhere]">{a.name}</span><span className="tabular-nums">{a.balance === null ? "Belum diisi" : rp(a.balance)}</span></span>
            <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{detail(a)}</span>
            {edit(a)}
          </li>
        )} />}
      {d.difference !== null && d.difference !== 0 && (
        <section aria-labelledby="h-sebab" className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:p-6">
          <h2 id="h-sebab" className="m-0 text-base font-semibold text-foreground">Yang bisa menjelaskan selisih</h2>
          {why.length > 0 && <dl className="m-0 grid min-w-0 gap-1.5 text-sm">{why.map(([k, v]) => <div key={k} className="flex min-w-0 flex-wrap justify-between gap-x-3"><dt>{k}</dt><dd className="m-0 ml-auto font-medium tabular-nums">{v}</dd></div>)}</dl>}
          <p className={muted}>
            {mayOpen(d.role, "/keuangan/mutasi")
              ? <>Periksa juga biaya admin bank, bunga, dan uang masuk yang belum dicatat. Catat pencairan di <Link href="/keuangan/mutasi" className={link}>Mutasi Pembayaran</Link> dan setoran kasir di <Link href="/keuangan/kas-kecil" className={link}>Kas Kecil</Link>.</>
              : <>Periksa juga biaya admin bank, bunga, dan uang masuk yang belum dicatat. Keuangan mencatat pencairan di Mutasi Pembayaran. Setoran kasir ada di <Link href="/keuangan/kas-kecil" className={link}>Kas Kecil</Link>.</>}
          </p>
        </section>
      )}
    </ListPage>
  );
}

export default function SaldoBankPage({ searchParams }: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} subtitle={SUBTITLE} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
