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
import { KpiRow, ListPage, PageTitle } from "../../../../components/templates/templates";
import { CARD_PAIRS } from "../../../../components/templates/tiers";
import { FormNotice } from "../../../../components/ui/form-notice";
import { LoadingList } from "../../../../components/ui/states";
import { type WasteRow, wasteTotals, weighed } from "../../../../modules/safety/recap";
import { COMMON, LIMIT_REACHED } from "../../keuangan/export-refusal";
import { PeriodStep } from "../period-step";
import { halfMonths, halfName, halfOk, halfStart, halfStep, monthName, monthOk, monthStep } from "../periods";
import { ask, loadRecap } from "./data";
import { activityParts, count, kg, MASKED_NOTE, type Part, wasteName } from "./labels";

export const metadata: Metadata = { title: "Rekap untuk Dinas" };
const TITLE = "Rekap untuk Dinas";
const PATH = "/kepatuhan/rekap";
const quiet = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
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
  const { d } = p;
  const waste = d.part === "limbah";
  const bq: Record<string, string> = p.wide ? { cabang: p.branch.id } : {};
  const period: Record<string, string> = waste ? { bagian: "limbah", semester: d.half } : { bulan: d.month };
  const href = (o: Record<string, string>, under = "") => { const s = new URLSearchParams({ ...o, ...bq }).toString(); return `${PATH}${under}${s && `?${s}`}`; };
  const month = (m: string) => (monthOk(m, p.today) ? { href: href({ bulan: m }), label: monthName(m) } : null);
  const half = (h: string) => (halfOk(h, p.today) ? { href: href({ bagian: "limbah", semester: h }), label: halfName(h) } : null);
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
  return (
    <ListPage as="section" title={TITLE} subtitle={`${p.branch.name}, ${waste ? `${halfName(d.half)} (${halfMonths(d.half)})` : monthName(d.month)}.`}
      secondary={[{ label: "Cetak", href: href(period, "/cetak"), icon: <Printer /> }, { label: "Unduh CSV", href: href(period, "/unduh"), icon: <Download />, download: true }]}
      tabsLabel="Bagian rekap" tabs={[{ label: "Kegiatan Klinik", href: href({}), active: !waste }, { label: "Limbah B3", href: href({ bagian: "limbah" }), active: waste }]}
      branch={<BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path={PATH} keep={period} />}
      toolbar={waste ? <PeriodStep label="Pilih semester" older={half(halfStep(d.half, -1))} newer={half(halfStep(d.half, 1))} /> : <PeriodStep label="Pilih bulan" older={month(monthStep(d.month, -1))} newer={month(monthStep(d.month, 1))} />}
      state={{ kind: "rows" }}>
      {refused && <FormNotice answer={{ error: refused }} />}
      <p className={quiet}>{waste ? "Dihitung dari Logbook Limbah B3. Salin angkanya ke laporan yang diminta dinas lingkungan hidup di kota Anda. Halaman ini tidak mengirim apa pun."
        : `Dihitung dari catatan klinik. Kedatangan yang hanya mengambil produk tidak ikut. Salin angkanya ke formulir dinas kesehatan di kota Anda. Halaman ini tidak mengirim apa pun.${d.a.masked ? ` ${MASKED_NOTE}` : ""}`}</p>
      {!waste ? <div data-slot="card-pairs" className={CARD_PAIRS}>{activityParts(d.a).map((x) => <PartList key={x.id} p={x} />)}</div>
        : d.w.rows.length === 0 ? (
          <FormSection stacked title="Limbah B3"><p className={quiet}>{`Tidak ada limbah B3 yang disimpan atau diserahkan pada ${halfName(d.half)}. `}<Link href={`/logbook?tab=b3_waste${p.wide ? `&cabang=${p.branch.id}` : ""}`} className="font-medium text-primary underline underline-offset-2">Buka Logbook Limbah</Link></p></FormSection>
        ) : (
          <>
            <KpiRow items={wasteTotals(d.w.rows, halfStart(d.half)).map((t) => ({ label: wasteName(t.category), value: kg(t.out), basis: `diserahkan. Masuk ${kg(t.in)}, sisa akhir ${kg(t.closing)}` }))} />
            <FormSection stacked title="Per bulan dan jenis" description="Selisih timbang muncul bila berat di manifes berbeda dari catatan limbah yang disimpan.">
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
