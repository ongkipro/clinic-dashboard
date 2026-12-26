// Jadwal Dokter, view "Hari Ini, Semua Petugas" (GAPS N02): who works at the branch today, for the front desk and Central CS, who cannot open Jadwal Praktik. Names, roles
// and hours; a person who is away stands last as "Tidak hadir", without the reason. Catat Berhalangan leads to Janji Terdampak (FF-2).
import { cn } from "cn";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import type { DataColumn } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage, type ListPageProps } from "../../../../components/templates/templates";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { dutyState, type OnDuty } from "../../../../modules/scheduling/rosters/duty";
import { dayLabel, ZONE } from "../../antrean/labels";
import { LateForm } from "../../antrean/late-form";
import { LateNow } from "../../antrean/waiting";
import { FormSection } from "../../../../components/templates/form-page";
import { outline } from "../daftar/view";
import { AskBranch } from "../../pembelian/frame";
import { loadDuty } from "./duty-data";

const PERFORMERS = ["doctor", "nurse", "therapist"]; // who has appointments
const HEAD = { title: "Jadwal Dokter", subtitle: "Semua petugas yang terjadwal hari ini." };

export async function OnDutyToday({ cabang, views }: { cabang?: string; views: ListPageProps["filters"] }) {
  const p = await loadDuty({ cabang });
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "no-branch") return <ListPage as="section" {...HEAD} filters={views} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "forbidden") return <ListPage as="section" {...HEAD} filters={views} state={{ kind: "permission", object: "daftar staf bertugas", page: "/jadwal/dokter", role: p.role }} />;
  if (p.kind === "choose") return <ListPage as="section" {...HEAD} filters={views} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/jadwal/dokter" keep={{ tampilan: "hari-ini" }} ask="Cabang mana yang ingin dilihat?" about="Petugas hari ini dibaca per cabang." /></ListPage>;
  const zone = ZONE[p.branch.timezone] ?? "";
  const hours = (s: OnDuty) => `${s.hours.map((h) => `${h.starts}–${h.ends}`.replaceAll(":", ".")).join(", ")} ${zone}`.trim();
  const roles = (s: OnDuty) => s.roles.map((r) => ROLE_LABEL[r]).join(", ");
  const state = (s: OnDuty) => {
    const d = dutyState(s, p.now);
    return d.state === "away" ? <StatusBadge tone="warning">Tidak hadir</StatusBadge> : d.state === "out" ? <StatusBadge tone="warning">{d.next ? `Kembali ${d.next.replace(":", ".")}` : "Tidak bisa bertugas"}</StatusBadge> : d.state === "on" ? <StatusBadge tone="success">Sedang bertugas</StatusBadge>
      : <StatusBadge tone="neutral">{d.next ? `Mulai ${d.next.replace(":", ".")}` : "Sudah selesai"}</StatusBadge>;
  };
  // the front desk hears first that somebody cannot go on: one press from here
  const absent = (s: OnDuty) => {
    if (!s.roles.some((r) => PERFORMERS.includes(r)) || dutyState(s, p.now).state === "over") return null;
    const known = s.away || s.out.length > 0;
    const q = new URLSearchParams({ cabang: p.branch.id, sebab: `tenaga:${s.id}` });
    return <Link href={`/jadwal/terdampak${known ? "" : "/catat"}?${q}`} prefetch={false} className={cn(outline, "whitespace-nowrap")}>{known ? "Urus Janji" : "Catat Berhalangan"}<span className="sr-only">{` ${s.name}`}</span></Link>;
  };
  const columns: [DataColumn<OnDuty>, ...DataColumn<OnDuty>[]] = [
    { id: "staf", label: "Staf", cell: (s) => <PersonCell name={s.name} staffId={s.id} /> },
    { id: "peran", label: "Peran", cell: roles, fill: true },
    { id: "jam", label: "Jam kerja", cell: (s) => <span className="tabular whitespace-nowrap">{s.away ? "–" : hours(s)}</span> },
    { id: "status", label: "Status", cell: state },
    { id: "aksi", label: "Aksi", numeric: true, cell: (s) => absent(s) },
  ];
  const ORDER = { on: 0, later: 1, over: 2, out: 3, away: 4 };
  const staff = [...p.staff].sort((a, b) => ORDER[dutyState(a, p.now).state] - ORDER[dutyState(b, p.now).state]); // who can be asked now stands first
  return (
    <>
    <ListPage noun="staf" as="section" title={HEAD.title} subtitle={`Semua petugas yang terjadwal di ${p.branch.name}, ${dayLabel(p.today)}.`} filters={views}
      figures={(p.people?.length ?? 0) > 0 && <LateNow people={p.people!} clinic={p.branch.name} />}
      branch={<BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal/dokter" keep={{ tampilan: "hari-ini" }} />}
      state={staff.length === 0 ? { kind: "empty", message: "Belum ada staf terjadwal hari ini. Jadwal diisi manajer di Jadwal Praktik." } : { kind: "rows" }}>
      <TableOrRows label="Staf hari ini" columns={columns} rows={staff} rowKey={(s) => s.id} row={(s) => (
        <WorkRow key={s.id} person staffId={s.id} name={s.name} detail={s.away ? roles(s) : `${roles(s)} · ${hours(s)}`} badge={state(s)} next={absent(s)} />
      )} />
    </ListPage>
    <FormSection id="terlambat" title="Petugas terlambat" description="Catat sekali. Perkiraan tunggu di Antrean dan Hari Ini ikut mundur, dan ada pesan untuk pasien yang belum datang." stacked>
      <LateForm ctx={p.ctx} branch={p.branch.id} people={p.people ?? []} />
    </FormSection>
    </>
  );
}
