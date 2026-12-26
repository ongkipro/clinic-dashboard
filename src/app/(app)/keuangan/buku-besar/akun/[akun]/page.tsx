// One account of Buku Besar (AU-money-3, 0559): opening balance, every entry with the document behind it and the balance after it, closing
// balance. The same period, branch and official months as Neraca saldo, so its figures are that account's row there. Readers: owner, finance, auditor.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { type DataColumn, Pager } from "../../../../../../components/templates/data-table";
import { type AppliedFilter, FILTER_FORM, FilterFields } from "../../../../../../components/templates/list-toolbar";
import { ItemCell } from "../../../../../../components/templates/person";
import { TableOrRows } from "../../../../../../components/templates/rows";
import { ListPage, Row } from "../../../../../../components/templates/templates";
import { BranchSelect } from "../../../../../../components/shell/branch-select";
import { FormDateRangePicker } from "../../../../../../components/ui/form-date-range";
import { PeriodNotice } from "../../../../../../components/ui/period-notice";
import type { AccountRow } from "../../../../../../modules/accounting/ledger/ledger";
import { Figures } from "../../../figures";
import { filters, loadAccount, pageOfSearch, type Search, SIZE, today } from "../../data";
import { account, accountHref, CLASS, day, documentOf, entryHref, eventLabel, rp } from "../../labels";
import { AccountPicker } from "./picker";

export const metadata: Metadata = { title: "Akun Buku Besar" };
const TITLE = "Akun Buku Besar";
const KEY = /^[a-z][a-z0-9_]{2,40}$/;
const muted = "m-0 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]";
const amount = (n: number) => (n ? rp(n) : "-");
/** "Bukti SETOR-MNT-2026-12-03": the line breaks before the number, never inside it. */
const Doc = ({ text }: { text: string }) => { const at = text.lastIndexOf(" ") + 1; return <>{text.slice(0, at)}<span className="whitespace-nowrap">{text.slice(at)}</span></>; };

async function Body({ params, searchParams }: { params: Promise<{ akun: string }>; searchParams: Promise<Search> }) {
  await connection();
  const { akun } = await params;
  const sp = await searchParams;
  if (!KEY.test(akun)) notFound();
  const f = filters(sp);
  const x = await loadAccount(akun, f, pageOfSearch(sp));
  if (x.kind === "redirect") redirect(x.to);
  if (x.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "jurnal dan buku besar", page: "/keuangan/buku-besar", role: x.role }} />;
  if (x.kind === "not-found") notFound();
  if (x.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "filtered-empty", message: "Filter tidak dapat dipakai.", clearHref: "/keuangan/buku-besar?bagian=neraca" }} />;
  const { l } = x;
  const path = `/keuangan/buku-besar/akun/${akun}`;
  const place = { from: f.from, to: f.to, branch: l.branch_id };
  const back = `/keuangan/buku-besar?${new URLSearchParams({ bagian: "neraca", dari: f.from, sampai: f.to, ...(l.branch_id ? { cabang: l.branch_id } : {}) })}`;
  const branch = (id: string | null) => (id ? x.branches.find((b) => b.id === id)?.name ?? "Cabang" : "Tanpa cabang");
  const t = today();
  const thisMonth = f.from === `${t.slice(0, 8)}01` && f.to === t;
  const reset = f.branch ? `${path}?cabang=${f.branch}` : path;
  const applied: AppliedFilter[] = thisMonth ? [] : [{ label: `Periode: ${day(f.from)} – ${day(f.to)}`, clearHref: reset }];
  const what = (r: AccountRow) => [l.branch_id ? null : branch(r.branch_id), r.day !== r.business_date ? `transaksi ${day(r.business_date)}` : null, r.memo].filter(Boolean).join(" · ");
  const columns: [DataColumn<AccountRow>, ...DataColumn<AccountRow>[]] = [
    { id: "tanggal", label: "Tanggal", cell: (r) => <span className="whitespace-nowrap">{day(r.day)}</span> },
    { id: "jurnal", label: "Jurnal", cell: (r) => <ItemCell name={eventLabel(r.event)} href={entryHref(r.entry_id)} code={what(r) || undefined} /> },
    { id: "dokumen", label: "Dokumen", cell: (r) => { const d = documentOf(r.document, x.role); return !d ? "-" : d.href ? <Link href={d.href} prefetch={false} className="font-medium text-primary underline-offset-2 hover:underline"><Doc text={d.text} /></Link> : <Doc text={d.text} />; } },
    { id: "debit", label: "Debit", numeric: true, cell: (r) => amount(r.debit) },
    { id: "kredit", label: "Kredit", numeric: true, cell: (r) => amount(r.credit) },
    { id: "saldo", label: "Saldo", numeric: true, cell: (r) => <span className="font-medium">{rp(r.balance)}</span> },
  ];
  const first = (l.page - 1) * SIZE;
  return (
    <ListPage as="section" title={account(l.account.label)} back={{ label: "Neraca saldo", href: back }} subtitle={`${CLASS[l.account.class]} · ${day(l.from)} – ${day(l.to)}${l.official && l.status.activated ? "" : " · pratinjau, bukan buku resmi"}`}
      branch={<>
        <BranchSelect all={x.ctx.b === ""} ctx={x.ctx} branches={x.branches} active={l.branch_id ?? ""} path={path} keep={{ dari: f.from, sampai: f.to }} />
        <AccountPicker active={akun} accounts={l.accounts.map((a) => ({ label: account(a.label), href: accountHref(a.key, place), key: a.key }))} />
      </>}
      toolbar={(
          <form method="get" action={path} aria-label="Filter periode" className={FILTER_FORM}>
            {f.branch && <input type="hidden" name="cabang" value={f.branch} />}
            <FilterFields applied={applied} resetHref={reset}>
              <label className="grid min-w-0 gap-1.5 text-sm font-medium">Periode
                <FormDateRangePicker defaultFrom={f.from} defaultTo={f.to} max={t} />
              </label>
            </FilterFields>
            <PeriodNotice from={f.from} to={f.to} />
          </form>
      )} state={{ kind: "rows" }}>
      <Figures items={[
        { id: "saldo-awal", label: "Saldo awal", value: rp(l.opening), note: `Sebelum ${day(l.from)}` },
        { id: "debit", label: "Debit", value: rp(l.debit), note: "Selama periode" },
        { id: "kredit", label: "Kredit", value: rp(l.credit), note: "Selama periode" },
        { id: "saldo-akhir", label: "Saldo akhir", value: rp(l.closing), note: `Sampai ${day(l.to)}` },
      ]} />
      {l.rows.length === 0 ? (
        <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
          Tidak ada jurnal untuk akun ini pada periode ini, jadi saldonya tetap.
        </p>
      ) : (
        <TableOrRows label={`Jurnal akun ${account(l.account.label)}`} columns={columns} rows={l.rows} rowKey={(r) => r.id} row={(r) => (
          <Row key={r.id} href={entryHref(r.entry_id)} title={eventLabel(r.event)} trailing={<span className="text-sm font-medium tabular-nums">{r.debit ? `Debit ${rp(r.debit)}` : `Kredit ${rp(r.credit)}`}</span>}
            subtitle={[day(r.day), documentOf(r.document, x.role)?.text, what(r), `saldo ${rp(r.balance)}`].filter(Boolean).join(" · ")} />
        )} />
      )}
      {l.pages > 1 && <Pager text={`Baris ${first + 1} sampai ${first + l.rows.length} dari ${l.total}, terlama dulu.`} pages={{ current: l.page, count: l.pages, href: (n) => accountHref(akun, place, n) }} />}
      <p className={muted}>Saldo ditampilkan sebagai debit − kredit, sama dengan Neraca saldo. Akun kewajiban, ekuitas dan pendapatan biasanya minus.</p>
    </ListPage>
  );
}

export default function AccountPage(props: { params: Promise<{ akun: string }>; searchParams: Promise<Search> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} state={{ kind: "loading" }} />}><Body {...props} /></Suspense>
    </main>
  );
}
