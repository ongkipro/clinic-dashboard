// Mulai Buku Resmi (0261, rulebook 77): the road from the preview to the official books — what is still missing, the opening entry (the lists of the
// software and what finance types), the two approvals of the accountant, and the owner's one start. After it: the opening entry and its corrections.
import type { Metadata } from "next";
import { cn } from "cn";
import { Check, Circle } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { type DataColumn, DataTable } from "../../../../../components/templates/data-table";
import { ListPage } from "../../../../../components/templates/templates";
import { Button } from "../../../../../components/ui/button";
import { Disclosure } from "../../../../../components/ui/disclosure";
import { FormMonthPicker } from "../../../../../components/ui/form-month";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import type { LedgerStart } from "../../../../../modules/accounting/start/start";
import { today } from "../data";
import { account, CLASS, day, month, rp } from "../labels";
import { loadStart } from "./data";
import { ActivateForm, CorrectForm, OpeningForm } from "./forms";
import { BLOCK, field, natural, steps } from "./labels";

export const metadata: Metadata = { title: "Mulai Buku Resmi" };
const TITLE = "Mulai Buku Resmi";
const SUBTITLE = "Isi saldo awal, minta persetujuannya, lalu Owner memulai buku resmi.";
const BACK = { label: "Jurnal & Buku Besar", href: "/keuangan/buku-besar" };
const panel = "grid min-w-0 content-start gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:p-6";
const h2 = "m-0 text-base font-semibold text-foreground";
const muted = "m-0 max-w-[65ch] text-sm text-muted-foreground [overflow-wrap:anywhere]";
// The steps (or the state of the books) stand first in the page and, from t4, at the right of the figures, where they stay in view.
const COLUMNS = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t4/page:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]";
const ASIDE = "@t4/page:col-start-2 @t4/page:row-start-1 [@media(min-height:40rem)]:@t4/page:sticky [@media(min-height:40rem)]:@t4/page:top-[calc(72px+var(--notice,0px))]";
const BODY = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t4/page:col-start-1 @t4/page:row-start-1";
const COMPANY = "Perusahaan, tanpa cabang";

type Line = LedgerStart["lines"][number];
const Lines = ({ s, names }: { s: LedgerStart; names: Record<string, string> }) => {
  const columns: [DataColumn<Line>, ...DataColumn<Line>[]] = [
    { id: "akun", label: "Akun", cell: (l) => account(l.label) },
    { id: "kelas", label: "Kelas", cell: (l) => CLASS[l.class] },
    { id: "cabang", label: "Cabang", cell: (l) => (l.branch_id ? names[l.branch_id] ?? "Cabang" : COMPANY) },
    { id: "asal", label: "Asal angka", cell: (l) => (l.own ? "Diisi Keuangan" : l.account === "opening_balance_equity" ? "Penyeimbang" : "Daftar rinci") },
    { id: "jumlah", label: "Jumlah", numeric: true, cell: (l) => rp(natural(l)) },
  ];
  return <DataTable caption="Saldo awal" columns={columns} rows={s.lines} rowKey={(l) => `${l.account}-${l.branch_id ?? "-"}-${l.own}`} />;
};

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const x = await loadStart(await searchParams);
  if (x.kind === "redirect") redirect(x.to);
  if (x.kind === "forbidden") return <ListPage as="section" title={TITLE} back={BACK} state={{ kind: "permission", object: "awal buku resmi", page: "/keuangan/buku-besar", role: x.role }} />;
  if (x.kind !== "ok") return <ListPage as="section" title={TITLE} back={BACK} state={{ kind: "filtered-empty", message: "Bulan itu tidak dapat dipakai.", clearHref: "/keuangan/buku-besar/mulai" }} />;
  const { s, ctx, branches } = x;
  const names = Object.fromEntries(branches.map((b) => [b.id, b.name]));
  const finance = s.role === "finance";
  if (s.activated) {
    return (
      <ListPage as="section" title={TITLE} back={BACK} subtitle={`Buku resmi berjalan sejak ${day(s.starts_on)}.`} state={{ kind: "rows" }}>
        <div className={COLUMNS}>
        <section aria-label="Status buku resmi" className={cn(panel, ASIDE)}>
          <div className="flex min-w-0 flex-wrap items-center gap-2"><StatusBadge tone="success">Buku resmi</StatusBadge></div>
          <p className={muted}>{`Dimulai oleh ${s.activated.by ?? "Owner"}. Laporan resmi berisi saldo awal ini dan jurnal sejak ${day(s.starts_on)}. Bulan sebelumnya tetap pratinjau dan tidak ikut dijumlahkan.`}</p>
        </section>
        <div className={BODY}>
        <h2 className={h2}>Saldo awal yang disetujui</h2>
        <Lines s={s} names={names} />
        {finance && (
          <section aria-label="Koreksi saldo awal" className={panel}>
            <h2 className={h2}>Koreksi saldo awal</h2>
            <p className={muted}>Bisa selama bulan pertama belum dikunci. Akun yang punya daftar rinci dikoreksi dari transaksinya.</p>
            <CorrectForm ctx={ctx} startsOn={s.starts_on} targets={s.accounts.flatMap((a) => [...branches.map((b) => ({ value: `${a.key}:${b.id}`, label: `${account(a.label)}, ${b.name}` })), { value: `${a.key}:-`, label: `${account(a.label)}, ${COMPANY}` }])} />
          </section>
        )}
        </div>
        </div>
      </ListPage>
    );
  }
  const own = Object.fromEntries(s.lines.filter((l) => l.own).map((l) => [field(l.account, l.branch_id), natural(l)]));
  const toolbar = (
    <form method="get" action="/keuangan/buku-besar/mulai" aria-label="Pilih bulan mulai" data-slot="toolbar" className="flex min-w-0 flex-wrap items-center gap-2 print:hidden">
      <label className="min-w-0 max-w-[14rem] flex-[1_1_9rem]"><span className="sr-only">Bulan mulai</span><FormMonthPicker name="bulan" defaultValue={s.starts_on.slice(0, 7)} max={today().slice(0, 7)} className="border-border text-sm" /></label>
      <Button type="submit" variant="outline" size="sm">Terapkan</Button>
    </form>
  );
  return (
    <ListPage as="section" title={TITLE} back={BACK} subtitle={SUBTITLE} toolbar={toolbar} state={{ kind: "rows" }}>
      <div className={COLUMNS}>
      <section aria-label="Langkah" className={cn(panel, ASIDE)}>
        <h2 className={h2}>{`Mulai ${month(s.starts_on)}`}</h2>
        <ol className="m-0 grid min-w-0 list-none grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-3 p-0 @t2/page:@max-t4/page:grid-cols-2">
          {steps(s).map((t) => (
            <li key={t.id} className="flex min-w-0 items-start gap-3 text-sm">
              {t.done ? <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" /> : <Circle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
              <span className="grid min-w-0 gap-0.5">
                <span className="font-medium">{t.label}<span className="sr-only">{t.done ? ", selesai" : ", belum"}</span></span>
                <span className="text-muted-foreground [overflow-wrap:anywhere]">{t.detail}{!t.done && t.href && <>{" "}<Link href={t.href} className="font-medium text-primary underline underline-offset-2">Buka Kepatuhan</Link></>}</span>
              </span>
            </li>
          ))}
        </ol>
        {s.role === "owner" && s.draft && <ActivateForm ctx={ctx} draft={s.draft.id} month={day(s.starts_on)} blocked={s.block && BLOCK[s.block]} />}
      </section>
      <div className={BODY}>
      {s.differences.length > 0 && (
        <section aria-label="Selisih dengan daftar" className={panel}>
          <h2 className={h2}>Belum sama dengan daftarnya</h2>
          <dl className="m-0 grid min-w-0 gap-1.5 text-sm">
            {s.differences.map((d) => (
              <div key={d.account} className="flex min-w-0 flex-wrap justify-between gap-x-3"><dt>{account(d.label)}</dt>
                <dd className="m-0 ml-auto tabular-nums">{`Jurnal ${rp(Math.abs(d.journal))}, daftar ${rp(Math.abs(d.detail))}`}</dd></div>
            ))}
          </dl>
          <p className={muted}>Selesaikan produk yang belum ditagih dan diskon yang menunggu. Sisanya dicatat Keuangan dengan jurnal manual.</p>
        </section>
      )}
      {finance && (
        <section aria-label="Isi saldo awal" className={panel}>
          <h2 className={h2}>{`Saldo kas dan bank per ${day(new Date(Date.parse(`${s.starts_on}T00:00:00Z`) - 86_400_000).toISOString())}`}</h2>
          <p className={muted}>Utang ke pasien, piutang, stok, pemasok, komisi, dan PPN diambil dari daftar rinci. Isi hanya akun di bawah ini.</p>
          <OpeningForm key={s.starts_on} ctx={ctx} startsOn={s.starts_on} accounts={s.accounts.map((a) => ({ ...a, label: account(a.label) }))} branches={[...branches, { id: null, name: COMPANY }]}
            values={own} source={s.draft?.starts_on === s.starts_on ? s.draft.source_note : ""} />
        </section>
      )}
      <h2 className={h2}>Saldo awal</h2>
      {s.lines.length === 0 ? <p role="status" className={muted}>Belum ada angka untuk bulan ini.</p> : <Lines s={s} names={names} />}
      <Disclosure summary="Catatan untuk bagian keuangan"><p className={muted}>Paket yang ditutup sebelum pembagian komisi dan pendapatannya diperbaiki ikut dibetulkan di sini, karena sisa paket diambil dari daftar rinci. Selisihnya masuk ke ekuitas saldo awal.</p></Disclosure>
      </div>
      </div>
    </ListPage>
  );
}

export default function MulaiPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} subtitle={SUBTITLE} back={BACK} state={{ kind: "loading" }} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
