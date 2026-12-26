// Target & Scorecard Staf (19:157, UX-35 ▸ Target, PR-47; HYG-NAV-1): the owner (tenant-wide or a branch) and a manager (its active
// branch) list staff with their target, attainment and scorecard through target_list (DEC-100); the owner sets targets (staff_target_set).
// Admin Pusat never (PR-63). No patient data.
import { cn } from "cn";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { type DataColumn, DataTable } from "../../../../components/templates/data-table";
import { FILTER_FORM, FilterFields } from "../../../../components/templates/list-toolbar";
import { PersonCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import { Card, CardContent, CardDescription, CardHeader } from "../../../../components/ui/card";
import { FormMonthPicker } from "../../../../components/ui/form-month";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_LABEL } from "../../../../components/ui/form-styles";
import { LoadingList } from "../../../../components/ui/states";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { SALES_BASIS, targetWords } from "../../../../modules/commission/targets/branch-words";
import { type BranchTarget, type BranchTargets, branchTargets, listTargets, type TargetList, type TargetRow } from "../../../../modules/commission/targets/targets";
import { renderedContext, type RenderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { listStaff, type StaffRow } from "../../../../modules/org/staff/staff";
import { attainment, PERIOD, periodLabel, rp, shiftPeriod, utilization } from "../../saya/target/model";
import { thisMonth } from "../../komisi/data";
import { bracketRole, nameAndRole } from "../roles";
import { SetBranchTargetForm, SetTargetForm } from "./forms";

export const metadata: Metadata = { title: "Target & Scorecard Staf" };
const TITLE = "Target & Scorecard Staf";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERFORMERS: ReadonlySet<string> = new Set(["doctor", "nurse", "therapist"]);
const h2 = "m-0 text-base font-semibold text-foreground";
const NONE = <><span aria-hidden="true">-</span><span className="sr-only">Tidak ada</span></>;
const ofBranch = (c: BranchTargets, ctx: RenderedContext): [DataColumn<BranchTarget>, ...DataColumn<BranchTarget>[]] => [
  { id: "cabang", label: "Cabang", cell: (r) => <span className="font-medium">{r.name}</span> },
  { id: "penjualan", label: "Penjualan", numeric: true, cell: (r) => rp(r.actual) },
  { id: "target", label: "Target", numeric: true, off: (r) => r.target === null, cell: (r) => (r.target === null ? "Belum ada" : rp(r.target)) },
  { id: "sisa", label: "Menuju target", off: (r) => r.target === null, cell: (r) => (r.target === null ? NONE : targetWords(r, c.over)) },
  ...(c.can_set ? [{ id: "aksi", label: "Aksi", cell: (r: BranchTarget) => <SetBranchTargetForm key={c.month} ctx={ctx} branchId={r.branch_id} name={r.name} month={c.month} monthLabel={periodLabel(c.month)} current={r.target} /> }] : []),
];
async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const asked = typeof sp.periode === "string" && PERIOD.test(sp.periode) ? sp.periode : null;
  const branch = typeof sp.cabang === "string" && UUID.test(sp.cabang) ? sp.cabang : null;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "target staf", page: "/staf/target" }} />;
  let d: TargetList;
  let cabang: BranchTargets | null;
  let roles: Map<string, StaffRow["roles"]>;
  try {
    [cabang, d, roles] = await withTenantContext(await appPool(), rc.active.context, async (db) => [
      await branchTargets(db, { month: asked && !asked.includes("Q") ? asked : null, branchId: branch }), await listTargets(db, { period: asked, branchId: branch }),
      new Map((await listStaff(db)).map((s) => [s.staffId, s.roles]))] as const);
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "target staf", page: "/staf/target", role: rc.active.context.actingRole }} />;
    if (e instanceof CommandError) return <ListPage as="section" title={TITLE} state={{ kind: "filtered-empty", message: "Filter ini tidak dapat ditampilkan.", clearHref: "/staf/target" }} />;
    throw e;
  }
  const q = (o: Record<string, string>) => {
    const u = new URLSearchParams(Object.entries({ cabang: branch ?? "", tampil: sp.tampil === "semua" ? "semua" : "", ...o }).filter(([, v]) => v)).toString();
    return u ? `/staf/target?${u}` : "/staf/target";
  };
  const chips = [
    { label: "Sebelumnya", href: q({ periode: shiftPeriod(d.period, -1) }), active: false },
    { label: "Periode ini", href: q({}), active: asked === null || asked === thisMonth() },
    ...(asked ? [{ label: "Berikutnya", href: q({ periode: shiftPeriod(d.period, 1) }), active: false }] : []),
  ];
  const ctx = renderedContext(rc.active.context);
  const state = d.rows.length > 0 ? { kind: "rows" as const }
    : branch ? { kind: "filtered-empty" as const, message: "Tidak ada staf untuk filter ini.", clearHref: "/staf/target" }
    : { kind: "empty" as const, message: "Belum ada staf dengan peran cabang atau BC." };
  // Only who performs treatments has a share of the working hours: 0% beside the best sales reads as a fault.
  const performs = (r: TargetRow) => r.scorecard.completed_services > 0 || !!roles.get(r.staff_id)?.some((x) => PERFORMERS.has(x.role));
  const roleOf = (r: TargetRow) => roles.get(r.staff_id)?.map((x) => ROLE_LABEL[x.role]).join(", ") ?? "";
  const person = (r: TargetRow) => <PersonCell name={r.staff} staffId={r.staff_id} role={bracketRole(roles.get(r.staff_id) ?? [])} href={`/staf/${r.staff_id}`} />;
  const monthly = d.period_kind !== "triwulan";
  // Targets exist for BCs only (PR-47): the other roles are judged on the scorecard, so they are not in the target table (audit V-R5 P1/P2).
  // Who neither worked nor has a target this period stands behind the filter; whoever sets targets still sees every BC.
  const has = (r: TargetRow) => r.target !== null || r.plans_actual > 0 || r.scorecard.completed_services > 0 || Number(r.closing_value_actual) !== 0 || Number(r.scorecard.commission_net) !== 0;
  const everyone = sp.tampil === "semua";
  const shown = everyone ? d.rows : d.rows.filter(has);
  const bcs = d.rows.filter((r) => r.is_bc && (d.can_set || everyone || has(r)));
  const targets: [DataColumn<TargetRow>, ...DataColumn<TargetRow>[]] = [
    { id: "staf", label: "Staf", cell: (r) => <PersonCell {...nameAndRole(r.staff)} /> },
    { id: "closing", label: "Nilai closing", numeric: true, cell: (r) => rp(Number(r.closing_value_actual)) },
    { id: "target", label: "Target", numeric: true, off: (r) => !r.target, cell: (r) => (r.target ? rp(Number(r.target.closing_value_target)) : "Belum ada") },
    { id: "capaian", label: "Capaian", numeric: true, off: (r) => attainment(r).pct === null, cell: (r) => { const a = attainment(r); return a.pct === null ? NONE : a.text.replace(" dari target", ""); } }, // the target stands beside it
    { id: "rencana", label: "Rencana", numeric: true, cell: (r) => (r.target?.plans_target == null ? r.plans_actual : `${r.plans_actual} dari ${r.target.plans_target}`) },
    ...(d.can_set ? [{ id: "aksi", label: "Aksi", cell: (r: TargetRow) => (
      // Keyed by the month: the saved message and the key of one month do not follow to another.
      <SetTargetForm key={d.period} ctx={ctx} staffId={r.staff_id} staffName={r.staff} period={d.period}
        current={r.target ? { closing: Number(r.target.closing_value_target), plans: r.target.plans_target } : null} />
    ) }] : []),
  ];
  return (
    <ListPage noun="staf" as="section" title={TITLE} subtitle={`Target penjualan BC dan hasil kerja semua staf pada ${periodLabel(d.period)}.${d.can_set ? "" : " Peran ini hanya lihat."}`} state={state}
      sort={chips} sortLabel="Periode" toolbar={
        <form method="get" action="/staf/target" aria-label="Filter target staf" className={FILTER_FORM}>
          {branch && <input type="hidden" name="cabang" value={branch} />}
          {!monthly && asked && <input type="hidden" name="periode" value={asked} />}
          <FilterFields applied={[
            ...(monthly && asked && asked !== thisMonth() ? [{ label: `Bulan: ${periodLabel(d.period)}`, clearHref: q({}) }] : []),
            ...(everyone ? [{ label: "Semua staf", clearHref: q({ ...(asked ? { periode: asked } : {}), tampil: "" }) }] : []),
          ]}>
            {/* A clinic with quarterly targets steps by quarter; there is no quarter picker. */}
            {monthly && (
              <div className="grid min-w-0 gap-1.5">
                <label htmlFor="periode-target" className={FIELD_LABEL}>Bulan</label>
                <FormMonthPicker id="periode-target" key={d.period} name="periode" defaultValue={d.period} required />
              </div>
            )}
            <div className="grid min-w-0 gap-1.5">
              <label htmlFor="tampil-target" className={FIELD_LABEL}>Staf</label>
              <FormSelect id="tampil-target" name="tampil" defaultValue={everyone ? "semua" : ""}>
                <option value="">Yang punya hasil atau target</option>
                <option value="semua">Semua staf</option>
              </FormSelect>
            </div>
          </FilterFields>
        </form>
      }>
      {/* two short tables of numbers: beside each other they keep a number near its name */}
      <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4", bcs.length > 0 && "@t5/page:grid-cols-[minmax(0,7fr)_minmax(0,6fr)]")}>
      {cabang && cabang.rows.length > 0 && (
        <Card role="region" aria-labelledby="target-cabang" className="col-span-full gap-4">
          <CardHeader>
            <h2 id="target-cabang" className={h2}>Target cabang</h2>
            <CardDescription className="text-xs">{`${SALES_BASIS}, ${periodLabel(cabang.month)}. Refund dan pembatalan menguranginya. Hanya untuk melihat arah bulan ini, bukan dasar komisi.`}</CardDescription>
          </CardHeader>
          <CardContent><DataTable caption="Target cabang" from="48em" rows={cabang.rows} rowKey={(r) => r.branch_id} columns={ofBranch(cabang, ctx)} /></CardContent>
        </Card>
      )}
      {bcs.length > 0 && (
        <Card role="region" aria-labelledby="target-bc" className="gap-4">
          <CardHeader>
            <h2 id="target-bc" className={h2}>Target BC</h2>
            <CardDescription className="text-xs tabular-nums">{`${bcs.length} orang. Rencana: rencana perawatan yang dipilih penuh oleh pasien.`}</CardDescription>
          </CardHeader>
          <CardContent><DataTable caption="Target BC" rows={bcs} rowKey={(r) => r.staff_id} columns={targets} /></CardContent>
        </Card>
      )}
      <Card role="region" aria-labelledby="scorecard" className="gap-4">
        <CardHeader>
          <h2 id="scorecard" className={h2}>Hasil kerja staf</h2>
          <CardDescription className="text-xs tabular-nums">{`${shown.length} orang. ${d.rows.length > shown.length ? `${d.rows.length - shown.length} lainnya belum punya hasil atau target pada periode ini, pilih Semua staf di Filter. ` : ""}Pemakaian jam kerja hanya dihitung untuk yang melakukan tindakan.`}</CardDescription>
        </CardHeader>
        <CardContent>
          {shown.length === 0 ? <p className="m-0 text-sm text-muted-foreground">Belum ada yang punya hasil atau target pada periode ini.</p> : <DataTable caption="Hasil kerja staf" from="48em" rows={shown} rowKey={(r) => r.staff_id} columns={[
            { id: "staf", label: "Staf", cell: person },
            { id: "peran", label: "Peran", off: (r) => !roleOf(r), cell: (r) => roleOf(r) || "Tanpa peran" },
            // completed_services counts treatments this person performed (target_scorecard, 0103), not services sold.
            { id: "tindakan", label: "Tindakan sebagai pelaksana", numeric: true, off: (r) => !performs(r), cell: (r) => (performs(r) ? r.scorecard.completed_services : "Bukan pelaksana") },
            { id: "utilisasi", label: "Pemakaian jam kerja", numeric: true, off: (r) => !performs(r) || r.scorecard.utilization_bps === null, cell: (r) => (performs(r) ? utilization(r.scorecard.utilization_bps) : "Tidak dihitung") },
            { id: "komisi", label: "Komisi bersih", numeric: true, cell: (r) => rp(Number(r.scorecard.commission_net)) },
          ]} />}
        </CardContent>
      </Card>
      </div>
    </ListPage>
  );
}

export default function TargetStafPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat target staf" />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
