// Bertugas Hari Ini (GAPS N02): who works at the branch today, for the front desk and Central CS, who cannot open Jadwal Staf. Names, roles and
// hours; a person who is away stands last as "Tidak hadir", without the reason. A read only.
import { Stethoscope } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import type { DataColumn } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage } from "../../../../components/templates/templates";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { OnDuty } from "../../../../modules/scheduling/rosters/duty";
import { dayLabel, ZONE } from "../../antrean/labels";
import { loadBertugas } from "./data";

export const metadata: Metadata = { title: "Bertugas Hari Ini" };
type Q = { cabang?: string };
const HEAD = { title: "Bertugas Hari Ini", subtitle: "Staf yang terjadwal bekerja di cabang ini hari ini." };

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const p = await loadBertugas(await searchParams);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "no-branch") return <ListPage as="section" {...HEAD} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "forbidden") return <ListPage as="section" {...HEAD} state={{ kind: "permission", object: "daftar staf bertugas", page: "/jadwal/bertugas", role: p.role }} />;
  const zone = ZONE[p.branch.timezone] ?? "";
  const hours = (s: OnDuty) => `${s.hours.map((h) => `${h.starts}–${h.ends}`.replaceAll(":", ".")).join(", ")} ${zone}`.trim();
  const roles = (s: OnDuty) => s.roles.map((r) => ROLE_LABEL[r]).join(", ");
  const state = (s: OnDuty) => <StatusBadge tone={s.away ? "warning" : "success"}>{s.away ? "Tidak hadir" : "Bertugas"}</StatusBadge>;
  const columns: [DataColumn<OnDuty>, ...DataColumn<OnDuty>[]] = [
    { id: "staf", label: "Staf", cell: (s) => <PersonCell name={s.name} /> },
    { id: "peran", label: "Peran", cell: roles, fill: true },
    { id: "jam", label: "Jam kerja", cell: (s) => <span className="tabular">{s.away ? "–" : hours(s)}</span> },
    { id: "status", label: "Status", cell: state },
  ];
  const staff = [...p.staff.filter((s) => !s.away), ...p.staff.filter((s) => s.away)]; // who can be asked today stands first
  return (
    <ListPage as="section" title={HEAD.title} subtitle={`${p.branch.name} · ${dayLabel(p.today)}`} secondary={[{ label: "Jadwal Dokter", href: "/jadwal/dokter", icon: <Stethoscope aria-hidden="true" /> }]}
      branch={<BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal/bertugas" />}
      state={staff.length === 0 ? { kind: "empty", message: "Belum ada staf terjadwal hari ini. Jadwal diisi manajer di Jadwal Praktik." } : { kind: "rows" }}>
      <TableOrRows label="Staf hari ini" columns={columns} rows={staff} rowKey={(s) => s.id} row={(s) => (
        <WorkRow key={s.id} person name={s.name} detail={roles(s)} next={s.away ? state(s) : <span className="tabular text-sm text-foreground">{hours(s)}</span>} />
      )} />
    </ListPage>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" {...HEAD} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
