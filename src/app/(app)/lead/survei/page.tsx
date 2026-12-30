// Survei Kepuasan & Ulasan (19:166, UX-18 ▸ Survei, PR-78; HYG-NAV-1): K26 (average and % ≤ 2) per visit branch and the latest surveys,
// through survey_summary / survey_list. The readers admit owner, central CS, manager, marketing and auditor (DEC-110, for dashboards and
// reports); this page is Manager and Marketing only (19:169, nav M MK), checked before any read (review r1 P1).
// A score only — no free text, no clinical content. Low scores open the branch manager's follow-up (Tindak Lanjut, linked from the low-score tile).
import { cn } from "cn";
import { ListChecks } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PesanSepiScene } from "../../../../components/art/scenes";
import { type DataColumn, Pager, UntilTier } from "../../../../components/templates/data-table";
import { FormRow, FormSection } from "../../../../components/templates/form-page";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { KpiRow, ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { type SurveyRow, surveyList, type SurveySummary, surveySummary } from "../../../../modules/crm/surveys/surveys";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { RecordSurveyForm, type SurveyVisit } from "../forms";
import { surveyComplaints } from "../../keluhan/lapor/survey";
import { ComplaintLink } from "../complaint-link";
import { unsurveyed, unsurveyedTotal } from "./visits";
import { avgText, FOLLOWUP, lowText, totals, who } from "./model";

export const metadata: Metadata = { title: "Survei Kepuasan & Ulasan" };
const TITLE = "Survei Kepuasan & Ulasan";
const ABOUT = "Penilaian pasien setelah kunjungan, dihitung menurut cabang tempat kunjungan.";
export const READERS = ["manager", "marketing"];
// Catat Survei on this page: the manager (survey_record also admits owner and central CS, who do not open this page; 19:169).
const RECORDERS = ["manager"];
const SHOWN = 50;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const card = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 rounded-[var(--radius-group)] border border-border bg-card p-[16px] min-[1180px]:p-[24px]"; // as the list card of ListPage
const jakarta = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const ago = (n: number) => jakarta(new Date(Date.now() - n * 86_400_000));
const fmtDay = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`));

const nameOf = (r: SurveyRow) => (r.consent_masked ? who(r) : r.patient_name ?? "Pasien");
const badge = (r: SurveyRow) => (r.score <= 2 ? <StatusBadge tone="danger">Rendah</StatusBadge> : null);
const followup = (r: SurveyRow) => (r.followup_state ? FOLLOWUP[r.followup_state] : "Tidak ada");
// one: every row is of the same branch (the manager), so the column says nothing
const columns = (records: boolean, reported: Map<string, string>, one: boolean): [DataColumn<SurveyRow>, ...DataColumn<SurveyRow>[]] => [
  { id: "pasien", label: "Pasien", cell: (r) => <PersonCell name={nameOf(r)} detail={<>{!r.consent_masked && <span className="block">{r.patient_mrn}</span>}{!one && <UntilTier at="t3">{r.branch_name}</UntilTier>}</>} /> },
  { id: "skor", label: "Skor", cell: (r) => <span className="flex min-w-0 flex-wrap items-center gap-2 tabular-nums">{r.score}{badge(r)}</span> },
  { id: "tanggal", label: "Tanggal", cell: (r) => <span className="whitespace-nowrap">{fmtDay(r.day)}</span> },
  ...(one ? [] : [{ id: "cabang", label: "Cabang", at: "t3" as const, cell: (r: SurveyRow) => <span className="block min-w-[10rem]">{r.branch_name}</span> }]),
  { id: "lanjut", label: "Tindak lanjut", cell: followup },
  ...(records ? [{ id: "aksi", label: "Aksi", cell: (r: SurveyRow) => r.score <= 2 && <ComplaintLink survey={r.id} reported={reported.get(r.id)} name={r.patient_name ?? ""} /> }] : []),
];

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const role = rc.kind === "ok" ? rc.active.context.actingRole : undefined;
  const refused = <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "survei", page: "/lead/survei", role }} />;
  if (rc.kind !== "ok" || !READERS.includes(rc.active.context.actingRole)) return refused;
  const sp = await searchParams;
  const to = typeof sp.sampai === "string" && DAY.test(sp.sampai) ? sp.sampai : jakarta(new Date());
  const from = typeof sp.dari === "string" && DAY.test(sp.dari) ? sp.dari : ago(29);
  let sum: SurveySummary[];
  let list: { role: string; rows: SurveyRow[] };
  let open: SurveyVisit[] = [];
  let openTotal = 0;
  let reported = new Map<string, string>();
  const records = RECORDERS.includes(rc.active.context.actingRole);
  try {
    [sum, list, open, openTotal, reported] = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      const summary = await surveySummary(db, { from, to });
      const rows = await surveyList(db, { from, to });
      const visits = records ? await unsurveyed(db) : [];
      const total = records ? await unsurveyedTotal(db) : 0;
      return [summary, rows, visits, total, await surveyComplaints(db, records ? rows.rows.filter((r) => r.score <= 2).map((r) => r.id) : [])] as const;
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return refused;
    if (e instanceof CommandError) return <ListPage as="section" title={TITLE} state={{ kind: "filtered-empty", message: "Rentang tanggal ini tidak dapat ditampilkan.", clearHref: "/lead/survei" }} />;
    throw e;
  }
  const t = totals(sum);
  const branchName = new Map(list.rows.map((r) => [r.branch_id, r.branch_name]));
  const periods = [
    { label: "30 hari", href: "/lead/survei", active: from === ago(29) },
    { label: "90 hari", href: `/lead/survei?dari=${ago(89)}`, active: from === ago(89) },
  ];
  const record = records && <RecordSurveyForm ctx={renderedContext(rc.active.context)} visits={open} total={openTotal} />;
  const head = { as: "section", title: TITLE, subtitle: ABOUT, actionSlot: record, tabs: periods, tabsLabel: "Periode",
    // the manager only: marketing reads the "Lama tidak datang" tasks, never these (followup_list, 0108)
    secondary: records && t.low > 0 ? [{ label: "Tindak Lanjut Skor Rendah", href: "/lead?segmen=tindak-lanjut&alasan=survey_low", icon: <ListChecks aria-hidden="true" /> }] : undefined } as const;
  if (t.total === 0) return <ListPage {...head} state={{ kind: "empty", art: <PesanSepiScene />, message: "Belum ada survei pada periode ini." }} />;
  const shown = list.rows.slice(0, SHOWN);
  const period = `${fmtDay(from)} sampai ${fmtDay(to)}`;
  return (
    <ListPage {...head} state={{ kind: "rows" }}>
      <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4", sum.length > 1 && "@t5/page:grid-cols-2")}>
      <KpiRow items={[
        { label: "Rata-rata skor", value: avgText(t), basis: `Dari ${t.total} survei, ${period}` },
        { label: "Skor 2 atau kurang", value: lowText(t), basis: "Otomatis menjadi tindak lanjut untuk manajer cabang" },
      ]} />
      {sum.length > 1 && (
        <FormSection title="Per cabang" description={period}>
          {sum.map((b) => <FormRow key={b.branch_id} label={branchName.get(b.branch_id) ?? "Cabang"}><p className="m-0 text-sm tabular-nums">{`${avgText(totals([b]))} · ${b.total} survei`}</p></FormRow>)}
        </FormSection>
      )}
      </div>
      <section aria-labelledby="survei-terbaru" data-slot="list-card" className={card}>
        <h2 id="survei-terbaru" className="m-0 text-base font-semibold text-foreground">Survei terbaru</h2>
        <TableOrRows label="Survei terbaru" rows={shown} rowKey={(r) => r.id} columns={columns(records && shown.some((r) => r.score <= 2), reported, new Set(shown.map((r) => r.branch_id)).size < 2)} row={(r) => (
          <WorkRow key={r.id} person name={nameOf(r)} badge={badge(r)} next={records && r.score <= 2 && <ComplaintLink survey={r.id} reported={reported.get(r.id)} name={r.patient_name ?? ""} />}
            detail={[`Skor ${r.score}`, fmtDay(r.day), r.branch_name, r.consent_masked ? null : r.patient_mrn, r.followup_state ? FOLLOWUP[r.followup_state] : null].filter(Boolean).join(" · ")} />
        )} />
        {/* the total is the summary's count: the list reader stops at 200 */}
        <Pager shown={Math.min(SHOWN, list.rows.length)} total={t.total} noun="survei terbaru" />
      </section>
    </ListPage>
  );
}

export default function SurveiPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} subtitle={ABOUT} /><LoadingList rows={4} label="Memuat survei" /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
