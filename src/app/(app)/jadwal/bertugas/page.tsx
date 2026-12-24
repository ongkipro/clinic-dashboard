// Bertugas Hari Ini (GAPS N02): who works at the branch today, for the front desk and Central CS, who cannot open Jadwal Staf. Names, roles and
// hours; a person who is away stands last as "Tidak hadir", without the reason. A read only.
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
import { dutyState, type OnDuty } from "../../../../modules/scheduling/rosters/duty";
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
  const state = (s: OnDuty) => {
    const d = dutyState(s, p.now);
    return d.state === "away" ? <StatusBadge tone="warning">Tidak hadir</StatusBadge> : d.state === "on" ? <StatusBadge tone="success">Sedang bertugas</StatusBadge>
      : <StatusBadge tone="neutral">{d.next ? `Mulai ${d.next.replace(":", ".")}` : "Sudah selesai"}</StatusBadge>;
  };
  const columns: [DataColumn<OnDuty>, ...DataColumn<OnDuty>[]] = [
    { id: "staf", label: "Staf", cell: (s) => <PersonCell name={s.name} /> },
    { id: "peran", label: "Peran", cell: roles, fill: true },
    { id: "jam", label: "Jam kerja", cell: (s) => <span className="tabular">{s.away ? "–" : hours(s)}</span> },
    { id: "status", label: "Status", cell: state },
  ];
  const ORDER = { on: 0, later: 1, over: 2, away: 3 };
  const staff = [...p.staff].sort((a, b) => ORDER[dutyState(a, p.now).state] - ORDER[dutyState(b, p.now).state]); // who can be asked now stands first
  return (
    <ListPage as="section" title={HEAD.title} subtitle={`${p.branch.name} · ${dayLabel(p.today)}`}
      branch={<BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal/bertugas" />}
      state={staff.length === 0 ? { kind: "empty", message: "Belum ada staf terjadwal hari ini. Jadwal diisi manajer di Jadwal Praktik." } : { kind: "rows" }}>
      <TableOrRows label="Staf hari ini" columns={columns} rows={staff} rowKey={(s) => s.id} row={(s) => (
        <WorkRow key={s.id} person name={s.name} detail={s.away ? roles(s) : `${roles(s)} · ${hours(s)}`} next={state(s)} />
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
