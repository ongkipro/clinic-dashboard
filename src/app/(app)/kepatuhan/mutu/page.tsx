// Mutu Layanan (/kepatuhan/mutu; migration 0397): the four national quality indicators of a clinic (Permenkes 30/2022): three per month, patient satisfaction per half
// year. Staff count on the printed sheets, write two totals here and copy the results into the system of the Ministry themselves; nothing is sent.
import type { Metadata } from "next";
import { ClipboardList, Printer } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import type { DataColumn } from "../../../../components/templates/data-table";
import { FormSection } from "../../../../components/templates/form-page";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { AskBranch } from "../../pembelian/frame";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { type Indicator, type QualityResult, qualityYear, surveySize } from "../../../../modules/safety/quality";
import { DateSteps } from "../../jadwal/daftar/view";
import { roleLabel } from "../../logbook/labels";
import { readBranch } from "../branch-reader";
import { halfMonths, halfName, halfOfMonth, halfOk, halfStart, monthName, monthOf, monthOk, monthStep } from "../periods";
import { ResultForm } from "./forms";
import { count, few, mark, MONTHLY, NAME, READERS, scoreText, targetText } from "./labels";

export const metadata: Metadata = { title: "Mutu Layanan" };
const TITLE = "Mutu Layanan";
const PATH = "/kepatuhan/mutu";
const quiet = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
type Line = { indicator: Indicator; period: string; periodName: string; now?: QualityResult };

const Result = ({ r, patients }: { r?: QualityResult; patients: number }) => r ? <span className="inline-flex flex-wrap items-center gap-2"><strong className="tabular-nums">{scoreText(r)}</strong><StatusBadge tone={mark(r, patients).tone}>{mark(r, patients).label}</StatusBadge></span>
  : <span className="text-muted-foreground">Belum diisi</span>;
const counted = (r: QualityResult) => r.indicator === "satisfaction" ? `${count(r.respondents!)} pasien, ${count(r.observed)} jawaban, jumlah nilai ${count(r.met)}` : `${count(r.met)} dari ${count(r.observed)}`;
const Counted = ({ x, patients }: { x: Line; patients: number }) => x.now ? <span className="grid min-w-0"><span className="tabular-nums">{counted(x.now)}</span>{few(x.now, patients) && <span className="text-xs text-warning">{few(x.now, patients)}</span>}</span> : <span className="text-muted-foreground">Belum ada hitungan</span>;

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const p = await readBranch(READERS, typeof q.cabang === "string" ? q.cabang : undefined, async (db, b) => {
    const month = monthOf(typeof q.bulan === "string" ? q.bulan : undefined, b.today);
    return { month, y: await qualityYear(db, b.branch.id, Number(month.slice(0, 4))) };
  });
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "mutu layanan", page: PATH, role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang aktif dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  if (p.kind === "choose") return <ListPage as="section" title={TITLE} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/kepatuhan/mutu" keep={{ bulan: typeof q.bulan === "string" ? q.bulan : undefined }} ask="Cabang mana yang ingin dilihat?" about="Mutu layanan dihitung per cabang." /></ListPage>;
  const { month, y } = p.d;
  const year = month.slice(0, 4);
  const find = (i: Indicator, period: string) => y.results.find((r) => r.indicator === i && r.period === period);
  const half = halfOfMonth(month);
  const monthly: Line[] = MONTHLY.map((i) => ({ indicator: i, period: `${month}-01`, periodName: monthName(month), now: find(i, `${month}-01`) }));
  const survey: Line = { indicator: "satisfaction", period: halfStart(half), periodName: halfName(half), now: find("satisfaction", halfStart(half)) };
  const patients = y.patients[half.endsWith("1") ? 0 : 1];
  const bq = p.wide ? `&cabang=${p.branch.id}` : "";
  const to = (m: string) => (monthOk(m, p.today) ? `${PATH}?bulan=${m}${bq}` : undefined);
  const fix = (x: Line) => y.can_write && <ResultForm key={`${x.indicator}${x.period}`} ctx={p.ctx} branch={p.branch.id} indicator={x.indicator} period={x.period} periodName={x.periodName} now={x.now} />;
  const by = (r?: QualityResult) => r ? <PersonCell name={r.recorded_name} role={roleLabel(r.recorded_as)} detail={roleLabel(r.recorded_as)} /> : null;
  const columns: [DataColumn<Line>, ...DataColumn<Line>[]] = [
    { id: "indikator", label: "Yang diukur", fill: true, cell: (x) => <span className="grid min-w-0"><span className="font-medium">{NAME[x.indicator]}</span><span className="text-xs text-muted-foreground">{`Target ${targetText(x.indicator)}`}</span></span> },
    { id: "hitungan", label: "Hitungan", cell: (x) => <Counted x={x} patients={patients} /> },
    { id: "hasil", label: "Hasil", cell: (x) => <Result r={x.now} patients={patients} /> },
    { id: "oleh", label: "Diisi oleh", off: (x) => !x.now, cell: (x) => by(x.now) },
    ...(y.can_write ? [{ id: "aksi", label: "Aksi", cell: (x) => <div className="grid min-w-0 justify-items-start gap-2">{fix(x)}</div> } satisfies DataColumn<Line>] : []),
  ];
  const table = (label: string, rows: Line[]) => (
    <TableOrRows wide label={label} columns={columns} rows={rows} rowKey={(x) => x.indicator} row={(x) => (
      <WorkRow key={x.indicator} name={NAME[x.indicator]} detail={`Target ${targetText(x.indicator)}`} badge={x.now && <StatusBadge tone={mark(x.now, patients).tone}>{mark(x.now, patients).label}</StatusBadge>} next={fix(x)}>
        <p className={quiet}>{x.now ? <><strong className="text-foreground">{scoreText(x.now)}</strong>{` · ${counted(x.now)}${few(x.now, patients) ? `. ${few(x.now, patients)}.` : ""}`}</> : "Belum diisi"}</p>
      </WorkRow>
    )} />
  );
  // The months of the year that have begun, newest first.
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(12 - i).padStart(2, "0")}`).filter((m) => monthOk(m, p.today));
  const cell = (r?: QualityResult) => (r ? <span className="inline-flex flex-wrap items-center gap-2 tabular-nums">{scoreText(r)}{mark(r).tone === "warning" && <StatusBadge tone="warning">{mark(r).label}</StatusBadge>}</span> : <span className="text-muted-foreground">Belum diisi</span>);
  const yearColumns: [DataColumn<string>, ...DataColumn<string>[]] = [
    { id: "bulan", label: "Bulan", cell: (m) => <Link href={`${PATH}?bulan=${m}${bq}`} prefetch={false} aria-label={`Buka hasil ${monthName(m)}`} className="inline-flex min-h-[var(--target)] items-center whitespace-nowrap font-medium text-primary no-underline hover:underline">{monthName(m)}</Link> },
    ...MONTHLY.map((i) => ({ id: i, label: NAME[i], cell: (m: string) => cell(find(i, `${m}-01`)) })),
  ];
  return (
    <ListPage as="section" title={TITLE} subtitle={`Empat ukuran mutu yang wajib dihitung setiap klinik. ${p.branch.name}, ${monthName(month)}.`}
      secondary={[{ label: "Cetak Lembar Hitung", href: `${PATH}/formulir${p.wide ? `?cabang=${p.branch.id}` : ""}`, icon: <ClipboardList /> }, { label: "Cetak Hasil", href: `${PATH}/cetak?tahun=${year}${bq}`, icon: <Printer /> }]}
      branch={<BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path={PATH} keep={{ bulan: month }} />}
      state={{ kind: "rows" }}>
      <FormSection stacked title="Hasil per bulan" action={<DateSteps prev={to(monthStep(month, -1))} next={to(monthStep(month, 1))} pick={{ by: "month", at: month, min: "2020-01", max: p.today.slice(0, 7), href: `${PATH}?bulan=TANGGAL${bq}` }}>{monthName(month)}</DateSteps>} description="Hitung di lembar kertas selama sebulan, lalu isi jumlahnya di sini. Nama petugas yang diamati tidak dicatat.">
        {table(`Hasil ${monthName(month)}`, monthly)}
      </FormSection>
      <FormSection stacked title={`Kepuasan pasien, ${halfName(half)}`}
        description={`${halfMonths(half)}. ${patients > 0 ? `${count(patients)} pasien datang, jadi mintalah paling sedikit ${count(surveySize(patients))} pasien mengisi kuesionernya.` : "Belum ada pasien yang datang pada semester ini."}`}>
        {table(`Kepuasan pasien ${halfName(half)}`, [survey])}
      </FormSection>
      <FormSection stacked title={`Sepanjang ${year}`} description="Salin hasilnya ke aplikasi mutu Kementerian Kesehatan. Halaman ini tidak mengirim apa pun.">
        <TableOrRows label={`Hasil per bulan ${year}`} columns={yearColumns} rows={months} rowKey={(m) => m} row={(m) => (
          <WorkRow key={m} href={`${PATH}?bulan=${m}${bq}`} name={monthName(m)} detail={MONTHLY.map((i) => { const r = find(i, `${m}-01`); return `${NAME[i]} ${r ? scoreText(r) : "belum diisi"}`; }).join(" · ")} />
        )} />
        <p className={quiet}>{`Kepuasan pasien: ${[`${year}-1`, `${year}-2`].filter((h) => halfOk(h, p.today)).map((h) => { const r = find("satisfaction", halfStart(h)); return `${halfName(h)} ${r ? `${scoreText(r)}${few(r, y.patients[h.endsWith("1") ? 0 : 1]) ? " (belum cukup data)" : ""}` : "belum diisi"}`; }).join(", ")}.`}</p>
      </FormSection>
    </ListPage>
  );
}

export default function MutuPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} label="Memuat mutu layanan" /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
