// The list of Insiden Keselamatan Pasien (UX-28 ▸ Insiden, 17:188, 19:96, PR-82; T-068), beside the open incident from t4 (../layout.tsx): the register of a branch for the facility
// head (owner and auditor read, picking the branch); every other role sees the incidents it
// reported and their state. Open first, newest first. Catat Insiden (its own page) for reporters at their active branch.
import { cn } from "cn";
import { Plus } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { BranchSelect } from "../../../../../components/shell/branch-select";
import { splitName } from "../../../../../components/shell/sidebar";
import { type DataColumn, UntilTier } from "../../../../../components/templates/data-table";
import { ItemCell, PersonCell } from "../../../../../components/templates/person";
import { TableOrRows } from "../../../../../components/templates/rows";
import { ListPage, Row } from "../../../../../components/templates/templates";
import { buttonVariants } from "../../../../../components/ui/button";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import type { Incident } from "../../../../../modules/safety/safety";
import { AskBranch } from "../../../pembelian/frame";
import { loadIncidents } from "../data";
import { READERS, CLASS_LABEL, roleLabel, STATE, when } from "../labels";

const TITLE = "Insiden Keselamatan Pasien";

const nameOf = (i: Incident) => `${CLASS_LABEL[i.classification].long} (${CLASS_LABEL[i.classification].short})`;
const Status = ({ i, register }: { i: Incident; register: boolean }) => (
  <span className="flex min-w-0 flex-wrap gap-1">
    {/* one badge for one state: an investigation without its result says so itself */}
    {i.state === "investigating" && !i.investigated_at && register
      ? <StatusBadge tone="warning">Investigasi belum selesai</StatusBadge>
      : <StatusBadge tone={STATE[i.state].tone}>{STATE[i.state].label}</StatusBadge>}
    {i.late && <StatusBadge tone="warning">Dilaporkan terlambat</StatusBadge>}
    {i.state === "closed" && Boolean(i.open_reports) && <StatusBadge tone="warning">Laporan ke luar belum lengkap</StatusBadge>}
  </span>
);
// The names keep room for a whole word beside six columns.
const Who = (p: { name: string; role?: string; detail?: string }) => <span className="block min-w-36"><PersonCell {...p} /></span>;
const columns = (register: boolean, tz: string): [DataColumn<Incident>, ...DataColumn<Incident>[]] => [
  { id: "insiden", label: "Insiden", cell: (i) => <ItemCell name={nameOf(i)} href={`/keluhan/insiden/${i.id}`} code={<>{i.summary}<UntilTier at="t4">{`${register ? `${i.reported_name}, ` : ""}${when(i.occurred_at, tz)}`}</UntilTier></>} /> },
  { id: "pasien", label: "Pasien", off: (i) => !i.patient_name, cell: (i) => (i.patient_name ? <Who name={i.patient_name} detail={i.patient_mrn} /> : i.has_patient ? "Tidak ditampilkan" : "Tanpa pasien") },
  ...(register ? [{ id: "pelapor", label: "Pelapor", at: "t4" as const, cell: (i: Incident) => <Who name={i.reported_name} role={roleLabel(i.reported_as)} detail={roleLabel(i.reported_as)} /> }] : []),
  { id: "waktu", label: "Waktu kejadian", at: "t4", cell: (i) => <span className="tabular-nums">{when(i.occurred_at, tz)}</span> },
  { id: "status", label: "Status", cell: (i) => <Status i={i} register={register} /> },
  { id: "aksi", label: "Aksi", cell: (i) => (
    <Link href={`/keluhan/insiden/${i.id}`} prefetch={false} aria-label={`Tinjau insiden ${CLASS_LABEL[i.classification].short}, ${when(i.occurred_at, tz)}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Tinjau</Link>
  ) },
];

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadIncidents(typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden" || d.kind === "not-found") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "insiden keselamatan pasien", page: "/keluhan/insiden", roles: [...READERS] as Role[], role: d.kind === "forbidden" ? d.role : undefined }} />;
  if (d.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  // without `pane`: beside an incident opened by its address there is no list to choose from, and the incident keeps the whole page
  if (d.kind === "choose") return <ListPage as="section" title={TITLE} state={{ kind: "rows" }}><AskBranch branches={d.branches} path="/keluhan/insiden" ask="Cabang mana yang ingin dilihat?" about="Insiden dicatat per cabang." /></ListPage>;
  const l = d.list;
  return (
    <ListPage noun="insiden" pane as="section" title={TITLE} subtitle={l.register ? "Kejadian yang membahayakan, atau hampir membahayakan, pasien." : "Insiden yang Anda laporkan. Hasil investigasinya tidak ditampilkan di sini."}
      primaryAction={l.can_report ? { label: "Catat Insiden", href: d.wide ? `/keluhan/insiden/baru?cabang=${d.branch.id}` : "/keluhan/insiden/baru", icon: <Plus /> } : undefined}
      branch={<BranchSelect ctx={d.ctx} branches={d.branches} active={d.branch.id} path="/keluhan/insiden" />}
      state={l.incidents.length === 0 ? { kind: "empty", message: l.register ? "Belum ada insiden di cabang ini." : "Anda belum melaporkan insiden." } : { kind: "rows" }}>
      <TableOrRows label={l.register ? "Register insiden" : "Laporan saya"} columns={columns(l.register, d.tz)} rows={l.incidents} rowKey={(i) => i.id} row={(i) => (
        <Row key={i.id} href={`/keluhan/insiden/${i.id}`} title={nameOf(i)} badge={<Status i={i} register={l.register} />}
          subtitle={<>{[when(i.occurred_at, d.tz), i.patient_name].filter(Boolean).join(" · ")}<span className="beside:hidden">{[i.patient_name && ` · ${i.patient_mrn}`, l.register && ` · dilaporkan ${splitName(i.reported_name, roleLabel(i.reported_as))[0]}`].filter(Boolean).join("")}</span></>}>
          <p className="m-0 line-clamp-2 text-sm [overflow-wrap:anywhere]">{i.summary}</p>
        </Row>
      )} />
    </ListPage>
  );
}

export default function DaftarInsiden({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<ListPage pane as="section" title={TITLE} state={{ kind: "loading" }} />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
