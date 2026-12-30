// Rekap untuk Dinas (/kepatuhan/rekap; migration 0397): what a branch did in a month, and its B3 waste of a half year, counted from the records of the clinic. For the
// forms of the health and the environment office, which differ per city: the clinic copies the figures, nothing is sent. Print and CSV show the same rows.
import type { Metadata } from "next";
import { Download, Printer } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import type { DataColumn } from "../../../../components/templates/data-table";
import { FormSection } from "../../../../components/templates/form-page";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { AskBranch } from "../../pembelian/frame";
import { KpiRow, ListPage, PageTitle } from "../../../../components/templates/templates";
import { FormNotice } from "../../../../components/ui/form-notice";
import { LoadingList } from "../../../../components/ui/states";
import { type WasteRow, wasteTotals, weighed } from "../../../../modules/safety/recap";
import { DateSteps } from "../../jadwal/daftar/view";
import { COMMON, LIMIT_REACHED } from "../../keuangan/export-refusal";
import { halfMonths, halfName, halfOk, halfStart, halfStep, interim, monthName, monthOk, monthStep } from "../periods";
import { ask, loadRecap } from "./data";
import { activityParts, count, kg, logbookHref, MASKED_NOTE, type Part, wasteName } from "./labels";

export const metadata: Metadata = { title: "Rekap untuk Dinas" };
const TITLE = "Rekap untuk Dinas";
const PATH = "/kepatuhan/rekap";
const quiet = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
// A name and its number: two columns from t3, or the number stands a page away from its name. Who came at the left, what was done at the right.
const PAIRS = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t3/page:grid-cols-2";
const RIGHT = new Set(["tindakan", "diagnosis", "rujukan"]);
const REFUSED: Record<string, string> = { batas: LIMIT_REACHED, isian: "Unduhan tidak dibuat: periodenya tidak dikenali.", akses: "Peran ini tidak dapat mengunduh rekap.", data: "Unduhan tidak dibuat: cabangnya tidak ditemukan." };

const PartList = ({ p }: { p: Part }) => (
  <FormSection stacked title={p.title} description={p.note}>
    {p.rows.length === 0 ? <p className={quiet}>{p.empty}</p> : (
      <dl className="m-0 grid min-w-0 divide-y divide-border">
        {p.rows.map((r) => (
          <div key={r.name} className="flex min-w-0 items-baseline justify-between gap-4 py-2 text-sm first:pt-0 last:pb-0">
            <dt className="min-w-0 [overflow-wrap:anywhere]">{r.name}</dt><dd className={`m-0 shrink-0 tabular-nums ${r.n === null ? "text-muted-foreground" : r.n === 0 ? "" : "font-semibold"}`}>{count(r.n)}</dd>
          </div>
        ))}
      </dl>
    )}
  </FormSection>
);

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = ask(sp);
  const p = await loadRecap(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "rekap untuk dinas", page: PATH, role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang aktif dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  if (p.kind === "choose") return <ListPage as="section" title={TITLE} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/kepatuhan/rekap" keep={q} ask="Cabang mana yang ingin dilihat?" about="Rekap dibuat per cabang." /></ListPage>;
  const { d } = p;
  const waste = d.part === "limbah";
  const bq: Record<string, string> = p.wide ? { cabang: p.branch.id } : {};
  const period: Record<string, string> = waste ? { bagian: "limbah", semester: d.half } : { bulan: d.month };
  const href = (o: Record<string, string>, under = "") => { const s = new URLSearchParams({ ...o, ...bq }).toString(); return `${PATH}${under}${s && `?${s}`}`; };
  const month = (m: string) => (monthOk(m, p.today) ? href({ bulan: m }) : undefined);
  const half = (h: string) => (halfOk(h, p.today) ? href({ bagian: "limbah", semester: h }) : undefined);
  const partial = interim(waste ? d.half : d.month, p.today);
  const refused = typeof sp.ekspor === "string" && Object.values(COMMON).some(([, c]) => c === sp.ekspor) ? REFUSED[sp.ekspor] : undefined;
  const columns: [DataColumn<WasteRow>, ...DataColumn<WasteRow>[]] = [
    { id: "bulan", label: "Bulan", cell: (r) => <span className="whitespace-nowrap">{monthName(r.month)}</span> },
    { id: "jenis", label: "Jenis limbah", fill: true, cell: (r) => <span className="font-medium">{wasteName(r.category)}</span> },
    { id: "awal", label: "Sisa awal", numeric: true, cell: (r) => kg(r.opening) },
    { id: "masuk", label: "Masuk", numeric: true, cell: (r) => kg(r.in) },
    { id: "keluar", label: "Diserahkan", numeric: true, cell: (r) => kg(r.out) },
    { id: "selisih", label: "Selisih timbang", numeric: true, off: (r) => weighed(r) === 0, cell: (r) => kg(weighed(r)) },
    { id: "akhir", label: "Sisa akhir", numeric: true, cell: (r) => <strong>{kg(r.closing)}</strong> },
  ];
  const wasteLog = logbookHref(p.ctx.r, p.wide ? p.branch.id : null);
  return (
    <ListPage as="section" title={TITLE} subtitle={`${p.branch.name}, ${waste ? `${halfName(d.half)} (${halfMonths(d.half)})` : monthName(d.month)}${partial ? `. ${partial}` : ""}. Salin ke formulir dinas ${waste ? "lingkungan hidup" : "kesehatan"}; tidak ada yang dikirim.`}
      secondary={[{ label: "Cetak", href: href(period, "/cetak"), icon: <Printer /> }, { label: "Unduh CSV", href: href(period, "/unduh"), icon: <Download />, download: true }]}
      tabsLabel="Bagian rekap" tabs={[{ label: "Kegiatan Klinik", href: href({}), active: !waste }, { label: "Limbah B3", href: href({ bagian: "limbah" }), active: waste }]}
      branch={<>
        {waste ? <DateSteps prev={half(halfStep(d.half, -1))} next={half(halfStep(d.half, 1))}>{halfName(d.half)}</DateSteps> : <DateSteps prev={month(monthStep(d.month, -1))} next={month(monthStep(d.month, 1))} pick={{ by: "month", at: d.month, min: "2020-01", max: p.today.slice(0, 7), href: href({ bulan: "TANGGAL" }) }}>{monthName(d.month)}</DateSteps>}
        <BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path={PATH} keep={period} />
      </>}
      state={{ kind: "rows" }}>
      {refused && <FormNotice answer={{ error: refused }} />}
      {!waste && d.a.masked && <p className={quiet}>{MASKED_NOTE}</p>}
      {!waste ? <div data-slot="card-pairs" className={PAIRS}>{[0, 1].map((side) => <div key={side} className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">{activityParts(d.a).filter((x) => (side === 1) === RIGHT.has(x.id)).map((x) => <PartList key={x.id} p={x} />)}</div>)}</div>
        : d.w.rows.length === 0 ? (
          <FormSection stacked title="Limbah B3"><p className={quiet}>{`Tidak ada limbah B3 yang disimpan atau diserahkan pada ${halfName(d.half)}. `}{wasteLog ? <Link href={wasteLog} className="font-medium text-primary underline underline-offset-2">Buka Logbook Limbah</Link> : "Limbah dicatat di Logbook oleh dokter, perawat, terapis, atau manajer."}</p></FormSection>
        ) : (
          <>
            <KpiRow items={wasteTotals(d.w.rows, halfStart(d.half)).map((t) => ({ label: wasteName(t.category), value: kg(t.out), basis: `diserahkan. Masuk ${kg(t.in)}, sisa akhir ${kg(t.closing)}` }))} />
            <FormSection stacked title="Per bulan dan jenis" description="Dihitung dari Logbook Limbah B3. Selisih timbang muncul bila berat di manifes berbeda dari catatan limbah yang disimpan.">
              <TableOrRows label="Limbah B3 per bulan dan jenis" columns={columns} rows={d.w.rows} rowKey={(r) => r.month + r.category} row={(r) => (
                <WorkRow key={r.month + r.category} name={wasteName(r.category)} detail={monthName(r.month)}>
                  <p className={quiet}>{`Sisa awal ${kg(r.opening)}, masuk ${kg(r.in)}, diserahkan ${kg(r.out)}${weighed(r) ? `, selisih timbang ${kg(weighed(r))}` : ""}, sisa akhir ${kg(r.closing)}`}</p>
                </WorkRow>
              )} />
            </FormSection>
          </>
        )}
    </ListPage>
  );
}

export default function RekapPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={5} label="Memuat rekap" /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
