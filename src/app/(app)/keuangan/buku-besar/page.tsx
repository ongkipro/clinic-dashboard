// Jurnal & Buku Besar (UX-22 ▸ Buku Besar, 17 :187, 19 :183, PR-26; T-105): chart of accounts, automatic journals from the domain events
// (the draft posting map), manual journals, trial balance, P&L, balance sheet and cash-flow summary per branch or consolidated.
// Every view says the books are a PREVIEW until the owner started them (0261: Mulai Buku Resmi); from then on the official months stand alone. Statements
// are generic by account class and not SAK-labelled (G2). Journal export is refused unless the map is signed AND the books are activated.
// Readers: owner, finance, auditor; finance writes. The preview is said once at the top; the trial balance is a table and a journal is one
// line that opens to its debit and credit lines.
import type { Metadata } from "next";
import { cn } from "cn";
import { ChevronRight, Download, Lock } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import type { DataColumn } from "../../../../components/templates/data-table";
import { type AppliedFilter, FILTER_FORM, FilterFields } from "../../../../components/templates/list-toolbar";
import { TableOrRows } from "../../../../components/templates/rows";
import { JumpLinks, ListPage } from "../../../../components/templates/templates";
import { ShowMore } from "../../../../components/dashboard/section-card";
import { buttonVariants } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { FormDateRangePicker } from "../../../../components/ui/form-date";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { ACCOUNT_CLASSES, type Journal, type Report } from "../../../../modules/accounting/ledger/ledger";
import { Figures } from "../figures";
import { PlainRow } from "../plain-row";
import { filters, type Filters, loadBukuBesar, today } from "./data";
import { ManualJournalForm } from "./forms";
import { account, CLASS, day, eventLabel, EXPORT_REFUSAL, KIND, month, rp, statusText } from "./labels";

export const metadata: Metadata = { title: "Jurnal & Buku Besar — Clinic Dashboard" };
const TITLE = "Jurnal & Buku Besar";
const SUBTITLE = "Laba rugi, posisi keuangan, saldo tiap akun, dan jurnalnya.";
const SHOWN = 10; // journals shown at once; the others open in place
const muted = "m-0 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]";
const panel = "grid min-w-0 content-start gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:p-6";
const row = "flex min-w-0 flex-wrap justify-between gap-x-3 text-sm";

const qs = (f: Filters) => {
  const p = new URLSearchParams({ dari: f.from, sampai: f.to });
  if (f.branch) p.set("cabang", f.branch);
  return p.toString();
};

function Statement({ title, rows, total, totalLabel }: { title: string; rows: { key: string; label: string; amount: number }[]; total: number; totalLabel: string }) {
  return (
    // the totals of two cards side by side stand on one line, whatever the number of accounts
    <section aria-label={title} className={cn(panel, "flex flex-col")}>
      <h3 className="m-0 text-base font-semibold text-foreground">{title}</h3>
      {rows.length === 0 ? <p className={muted}>Belum ada saldo.</p> : (
        <dl className="m-0 flex min-w-0 flex-1 flex-col gap-1.5">
          {rows.map((r) => <div key={r.key} className={row}><dt className="min-w-0 [overflow-wrap:anywhere]">{account(r.label)}</dt><dd className="m-0 ml-auto tabular-nums">{rp(r.amount)}</dd></div>)}
          <div className={`${row} mt-auto border-t border-border pt-2 font-semibold`}><dt>{totalLabel}</dt><dd className="m-0 ml-auto tabular-nums">{rp(total)}</dd></div>
        </dl>
      )}
    </section>
  );
}

function Statements({ r }: { r: Report }) {
  const rev = r.income.filter((x) => x.class === "revenue");
  const exp = r.income.filter((x) => x.class === "expense");
  const by = (c: string) => r.balance_sheet.filter((x) => x.class === c);
  const sum = (xs: { amount: number }[]) => xs.reduce((s, x) => s + x.amount, 0);
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t2/page:grid-cols-2 @t5/page:grid-cols-4">
      <Statement title="Laba rugi: pendapatan" rows={rev} total={sum(rev)} totalLabel="Total pendapatan" />
      <Statement title="Laba rugi: beban" rows={exp} total={sum(exp)} totalLabel="Total beban" />
      <Statement title="Posisi keuangan: aset" rows={by("asset")} total={sum(by("asset"))} totalLabel="Total aset" />
      <Statement title="Posisi keuangan: kewajiban dan ekuitas" rows={[...by("liability"), ...by("equity"), { key: "retained", label: "Laba (rugi) berjalan", amount: r.retained }]}
        total={sum(by("liability")) + sum(by("equity")) + r.retained} totalLabel="Total kewajiban dan ekuitas" />
    </div>
  );
}

type Balance = Report["trial_balance"][number];
const BALANCE: [DataColumn<Balance>, ...DataColumn<Balance>[]] = [
  { id: "akun", label: "Akun", cell: (a) => account(a.label) },
  { id: "kelas", label: "Kelas", cell: (a) => CLASS[a.class] },
  { id: "awal", label: "Saldo awal", numeric: true, cell: (a) => rp(a.opening) },
  { id: "debit", label: "Debit", numeric: true, cell: (a) => rp(a.debit) },
  { id: "kredit", label: "Kredit", numeric: true, cell: (a) => rp(a.credit) },
  { id: "akhir", label: "Saldo akhir", numeric: true, cell: (a) => <span className="font-medium">{rp(a.closing)}</span> },
];
function Entries({ entries, label, activated }: { entries: Journal["entries"]; label: string; activated: boolean }) {
  return (
    <ul aria-label={label} className="m-0 grid min-w-0 list-none divide-y divide-border overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0">
      {entries.map((e) => (
        <li key={e.id} className="min-w-0">
          <details className="group min-w-0">
            <summary className="flex min-h-13 cursor-pointer list-none flex-wrap items-center gap-x-3 px-4 py-2 text-sm hover:bg-accent [&::-webkit-details-marker]:hidden">
              <span className="flex min-w-0 flex-[1_1_9rem] items-center gap-1.5">
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform duration-[var(--dur-press)] group-open:rotate-90 motion-reduce:transition-none" />
              <span className="grid min-w-0 gap-0.5">
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-medium [overflow-wrap:anywhere]">{eventLabel(e.event)}{e.kind !== "auto" && <StatusBadge tone="neutral">{KIND[e.kind]}</StatusBadge>}{e.official === false && activated && <StatusBadge tone="warning">Pratinjau</StatusBadge>}</span>
                <span className={muted}>{`${day(e.business_date)}${e.period !== e.business_date.slice(0, 7) || e.original_period !== e.period ? ` · masuk periode ${month(e.period)}` : ""}${e.original_period !== e.period ? `, asal ${month(e.original_period)}` : ""}${e.memo ? ` · ${e.memo}` : ""}`}</span>
              </span>
              </span>
              <span className="ml-auto text-right font-medium tabular-nums">{rp(e.lines.reduce((s, l) => s + l.debit, 0))}</span>
            </summary>
            <dl className="m-0 grid min-w-0 gap-1 border-t border-border bg-muted/30 px-4 py-3 pl-[38px]">
              {e.lines.map((l, i) => (
                <div key={i} className={row}><dt className="min-w-0 [overflow-wrap:anywhere]">{account(l.label)}</dt>
                  <dd className="m-0 ml-auto tabular-nums">{l.debit ? `Debit ${rp(l.debit)}` : `Kredit ${rp(l.credit)}`}</dd></div>
              ))}
            </dl>
          </details>
        </li>
      ))}
    </ul>
  );
}

// the parts of this long page, linked under the filter (ADAPTIVE.md 4.13)
const PARTS = [{ id: "laporan", label: "Laporan" }, { id: "neraca", label: "Neraca saldo" }, { id: "jurnal", label: "Jurnal" }, { id: "ekspor", label: "Ekspor jurnal" }];

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const sp = await searchParams;
  const f = filters(sp);
  const refusal = typeof sp.ekspor === "string" && Object.hasOwn(EXPORT_REFUSAL, sp.ekspor) ? EXPORT_REFUSAL[sp.ekspor] : undefined;
  const x = await loadBukuBesar(f);
  if (x.kind === "redirect") redirect(x.to);
  if (x.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "jurnal dan buku besar", page: "/keuangan/buku-besar", role: x.role }} />;
  if (x.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "filtered-empty", message: "Filter tidak dapat dipakai.", clearHref: "/keuangan/buku-besar" }} />;
  const { r, j } = x;
  const st = statusText(r.status);
  const from = r.official && r.status.activated ? r.from : f.from; // the official months stand alone (0261)
  const t = today();
  // This month to today is what the page opens with, so it is no applied filter.
  const thisMonth = f.from === `${t.slice(0, 8)}01` && f.to === t;
  const applied: AppliedFilter[] = [];
  if (!thisMonth) applied.push({ label: `Periode: ${day(f.from)} – ${day(f.to)}`, clearHref: f.branch ? `/keuangan/buku-besar?cabang=${f.branch}` : "/keuangan/buku-besar" });
  if (f.branch) applied.push({ label: `Cabang: ${x.branches.find((b) => b.id === f.branch)?.name ?? "Cabang"}`, clearHref: `/keuangan/buku-besar?${qs({ ...f, branch: null })}` });
  const finance = x.role === "finance";
  const cash = Object.entries(r.cash_flow) as [keyof typeof CLASS, number][];
  const toolbar = (
    <form method="get" action="/keuangan/buku-besar" aria-label="Filter periode" className={FILTER_FORM}>
      <FilterFields applied={applied} resetHref="/keuangan/buku-besar">
        <label className="grid min-w-0 gap-1.5 text-sm font-medium">Periode
          <FormDateRangePicker defaultFrom={f.from} defaultTo={f.to} max={t} />
        </label>
        <label className="grid min-w-0 gap-1.5 text-sm font-medium">Cabang
          <FormSelect name="cabang" defaultValue={f.branch ?? ""}>
            <option value="">Semua Cabang</option>
            {x.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </FormSelect>
        </label>
      </FilterFields>
    </form>
  );
  return (
    <ListPage as="section" title={TITLE} subtitle={SUBTITLE} toolbar={toolbar} state={{ kind: "rows" }}>
      {refusal && <FormNotice answer={{ error: refusal }} />}
      <JumpLinks items={PARTS} />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t4/page:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
      <section aria-label="Status buku" className={panel} role="status">
        <div className="flex min-w-0 flex-wrap items-center gap-2"><StatusBadge tone={r.status.activated ? "success" : "warning"}>{st.title}</StatusBadge></div>
        <p className="m-0 max-w-[65ch] text-sm [overflow-wrap:anywhere]">{`${st.detail} Laporan di halaman ini ringkasan internal, belum laporan keuangan standar akuntansi.`}</p>
        {r.status.activated && r.official === false && <p className="m-0 max-w-[65ch] text-sm">Periode ini sebelum buku resmi dimulai, jadi angkanya pratinjau.</p>}
        {from !== f.from && <p className="m-0 max-w-[65ch] text-sm">{`Laporan dimulai ${day(from)}, hari pertama buku resmi.`}</p>}
        <Link href="/keuangan/buku-besar/mulai" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-self-start no-underline")}>{r.status.activated ? "Lihat Saldo Awal" : "Mulai Buku Resmi"}</Link>
        {r.status.locked_periods.length > 0 && <p className={muted}>{`Periode terkunci: ${r.status.locked_periods.map(month).join(", ")}`}</p>}
        <Disclosure summary="Detail teknis"><p className={muted}>{`Pemetaan akun: ${st.version}`}</p></Disclosure>
      </section>
      <Figures items={[
        { id: "laba", label: "Laba (rugi) periode", value: rp(r.net_income), note: `${from === f.to ? day(f.to) : `${day(from)} – ${day(f.to)}`}${r.official && r.status.activated ? "" : " · pratinjau"}` },
        { id: "jurnal", label: "Jurnal pada periode", value: j.entries.length >= 200 ? "200+" : String(j.entries.length), note: j.entries.length >= 200 ? "200 terbaru ditampilkan" : "Otomatis, manual dan pembalik" },
        { id: "saldo", label: "Neraca saldo", value: r.balanced ? "Seimbang" : "Tidak seimbang", note: f.branch ? "Debit = kredit untuk baris cabang ini saja" : "Debit = kredit" },
      ]} />
      </div>

      <h2 id="laporan" className="m-0 scroll-mt-20 text-base font-semibold text-foreground">Laporan</h2>
      <Statements r={r} />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t2/page:grid-cols-2">
        <section aria-label="Arus kas" className={panel}>
          <h3 className="m-0 text-base font-semibold text-foreground">Ringkasan arus kas</h3>
          {cash.length === 0 ? <p className={muted}>Belum ada mutasi kas, bank atau kliring.</p> : (
            <>
              {/* each row: the net movement of cash, bank and clearing against accounts of that class (the reader's grouping); the rows sum to
                  the net change, shown as the total */}
              <dl className="m-0 grid min-w-0 gap-1.5">
                {cash.map(([k, a]) => <div key={k} className={row}><dt>{`Kas bersih dari akun ${(CLASS[k] ?? k).toLowerCase()}`}</dt><dd className="m-0 ml-auto tabular-nums">{rp(a)}</dd></div>)}
                <div className={`${row} border-t border-border pt-2 font-semibold`}><dt>Perubahan kas bersih</dt><dd className="m-0 ml-auto tabular-nums">{rp(cash.reduce((s, [, a]) => s + a, 0))}</dd></div>
              </dl>
            </>
          )}
        </section>
        {/* T-105 G-Q4 U1–U4 (Panel 2): an accounting exception, visible — not a fix: no journal is posted for these hand-overs */}
        <section aria-label="Selisih penyerahan produk" className={panel}>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="m-0 text-base font-semibold text-foreground">Selisih penyerahan produk</h3>
            {x.hx.fractional + x.hx.unlinked > 0 && <StatusBadge tone="warning">Belum tercatat di buku</StatusBadge>}
          </div>
          {x.hx.fractional + x.hx.unlinked === 0 ? (
            <p className="m-0 text-sm text-muted-foreground">Semua penyerahan produk sudah tertaut ke tagihan.</p>
          ) : (
            <>
              <dl className="m-0 grid min-w-0 gap-1">
                <div className={row}><dt>Belum tertaut ke tagihan</dt><dd className="m-0 tabular-nums">{x.hx.unlinked}</dd></div>
                <div className={row}><dt>Kuantitas pecahan</dt><dd className="m-0 tabular-nums">{x.hx.fractional}</dd></div>
              </dl>
              {/* the rule only when rows exist; an all-clear card is one line (V3 /keuangan/rekon, R2 049) */}
              <p className={muted}>{`Produk yang sudah diserahkan (${day(f.from)} – ${day(f.to)}, menurut tanggal serah) tetapi belum ada di tagihan. Harga modalnya baru masuk jurnal setelah diselesaikan.`}</p>
            </>
          )}
          <Link href={`/keuangan/buku-besar/penyerahan?${qs(f)}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-self-start no-underline")}>{finance && x.hx.fractional + x.hx.unlinked > 0 ? "Selesaikan" : "Lihat Daftar"}</Link>
        </section>
      </div>

      {/* from t5 the journals stand beside the balances */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t5/page:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid min-w-0 gap-1">
        <h2 id="neraca" className="m-0 scroll-mt-20 text-base font-semibold text-foreground">Neraca saldo</h2>
        {/* the reader's closing is debit − credit for every account; a liability or revenue balance therefore reads negative (R2 049 P2) */}
        <p className={muted}>Saldo ditampilkan sebagai debit − kredit, jadi saldo normal akun kewajiban, ekuitas dan pendapatan tampil minus.</p>
      </div>
      <TableOrRows label="Neraca saldo per akun" columns={BALANCE} rowKey={(a) => a.key}
        rows={[...r.trial_balance].sort((a, b) => ACCOUNT_CLASSES.indexOf(a.class) - ACCOUNT_CLASSES.indexOf(b.class) || a.label.localeCompare(b.label))}
        row={(a) => (
          <PlainRow key={a.key} title={account(a.label)} trailing={rp(a.closing)}
            subtitle={`${CLASS[a.class]} · awal ${rp(a.opening)} · debit ${rp(a.debit)} · kredit ${rp(a.credit)}`} />
        )} />
      </div>

      {/* 52em, as a worklist: the amount stays near its event; an open Jurnal Manual takes all the room */}
      <div className="grid min-w-0 max-w-[52em] has-[form]:max-w-none grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 id="jurnal" className="m-0 scroll-mt-20 text-base font-semibold text-foreground">Jurnal</h2>
        {/* the open Jurnal Manual takes the full width under the title */}
        {finance && <div className="flex min-w-0 flex-wrap items-start gap-2 has-[form]:basis-full">
          <ManualJournalForm ctx={x.ctx} accounts={j.accounts.map((a) => ({ ...a, label: account(a.label) }))} branches={x.branches} today={t} />
          <Link href="/keuangan/tutup-bulan" className={cn(buttonVariants({ variant: "outline" }), "no-underline")}><Lock aria-hidden="true" />Tutup Bulan</Link>
        </div>}
      </div>
      {j.entries.length === 0 ? (
        <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">Belum ada jurnal pada periode ini.</p>
      ) : (
        <div className="grid min-w-0 gap-2">
          <Entries label="Daftar jurnal" activated={r.status.activated} entries={j.entries.slice(0, SHOWN)} />
          {j.entries.length > SHOWN && <ShowMore n={j.entries.length - SHOWN}><Entries label="Jurnal lainnya" activated={r.status.activated} entries={j.entries.slice(SHOWN)} /></ShowMore>}
        </div>
      )}
      </div>
      </div>

      <h2 id="ekspor" className="m-0 scroll-mt-20 text-base font-semibold text-foreground">Ekspor jurnal</h2>
      {finance ? (
        <section aria-label="Ekspor jurnal" className={panel}>
          {r.status.state === "active"
            // no `download`: a refusal brings the reader back here with the reason
            ? <a href={`/keuangan/buku-besar/ekspor?${qs(f)}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-self-start no-underline")}><Download aria-hidden="true" className="size-4" />Ekspor Jurnal (CSV)</a>
            : r.status.map_signed
              ? <p className="m-0 text-sm" role="status">Ekspor jurnal terkunci sampai Owner memulai buku resmi.</p>
              : (
                <p className="m-0 text-sm" role="status">
                  Ekspor jurnal terkunci sampai pemetaan akun disetujui akuntan.{" "}
                  <Link href="/kepatuhan/posting_map_signoff" className="font-medium text-primary underline underline-offset-2">Lihat di Kepatuhan</Link>
                </p>
              )}
          <p className={muted}>CSV jurnal berisi tanggal, kode cabang, akun, debit, kredit dan referensi; tanpa nama atau data klinis pasien.</p>
        </section>
      ) : (
        <p className={muted}>Mode baca: pemilik dan auditor melihat buku besar tanpa mengubah atau mengekspor.</p>
      )}
    </ListPage>
  );
}

export default function BukuBesarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} subtitle={SUBTITLE} state={{ kind: "loading" }} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
