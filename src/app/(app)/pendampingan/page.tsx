// Pendampingan (UX-7 list, 19:86, PR-9; T-051): the BC's patients of today at the active branch, with the
// intake state (a sent intake shows where the doctor is) and the BC Pembimbing. Status filter chips (Semua · Belum
// Dimulai · Draf · Terkirim) with their counts and a filtered-empty reset. BC only.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { HariTenangScene } from "../../../components/art/scenes";
import { PersonCell, PersonName } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../components/templates/templates";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../components/ui/worklist-refresh";
import { notStarted } from "../../../modules/clinical/intake/intake";
import { loadQueue } from "./data";
import { ZONE } from "../jadwal/labels";
import { RowLink } from "../pemeriksaan/row-link";
import { NoBranch } from "../ruang/no-branch";
import { AFTER_SENT, INTAKE_STATE } from "./labels";

export const metadata: Metadata = { title: "Pendampingan — Clinic Dashboard" };

// One label per state: the chip and the row badge use the same words (labels.ts INTAKE_STATE).
const FILTERS = [
  { key: "semua", label: "Semua" },
  { key: "belum", label: INTAKE_STATE.none.label },
  { key: "draf", label: INTAKE_STATE.draft.label },
  { key: "terkirim", label: INTAKE_STATE.sent.label },
] as const;
// The branch's own clock and zone word ("08.15 WIB").
const time = (d: Date, tz: string) => `${new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz }).format(d)} ${ZONE[tz] ?? ""}`.trim();

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const filter = typeof q.status === "string" && FILTERS.some((f) => f.key === q.status) ? q.status : "semua";
  const d = await loadQueue();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Pendampingan" state={{ kind: "permission", object: "pendampingan", page: "/pendampingan", role: d.role }} />;
  if (d.kind === "no-branch") return <NoBranch title="Pendampingan" />;
  const open = d.queue.visits.filter((v) => !v.closed);
  const state = (v: (typeof open)[number]) => (v.intakeState ?? "none") as keyof typeof INTAKE_STATE;
  const inFilter = (v: (typeof open)[number], key: string) => key === "semua" || (key === "belum" && notStarted(v)) || (key === "draf" && v.intakeState === "draft") || (key === "terkirim" && v.intakeState === "sent");
  const shown = open.filter((v) => inFilter(v, filter));
  type Visit = (typeof shown)[number];
  const person = (v: Visit) => ({ name: v.patientName, href: `/pendampingan/${v.id}` });
  const status = (v: Visit) => { const st = ((v.intakeState === "sent" || (!v.intakeState && !notStarted(v))) && AFTER_SENT[v.doctor]) || INTAKE_STATE[state(v)]; return <StatusBadge tone={st.tone}>{st.label}</StatusBadge>; };
  // the BC Pembimbing only when it is another BC (on the BC's own queue it would name herself on every row)
  const guide = (v: Visit) => (v.authorName && v.authorId !== d.staffId ? v.authorName : null);
  const next = (v: Visit) => <RowLink href={`/pendampingan/${v.id}`} name={v.patientName} step={v.intakeState === "sent" || (!v.intakeState && !notStarted(v)) ? undefined : v.intakeState === "draft" ? "Lanjutkan" : "Mulai"} />;
  return (
    <ListPage
      as="section"
      title="Pendampingan"
      subtitle={`Pasien yang sudah datang hari ini di ${d.queue.branchName}. Catat keluhannya, lalu kirim ke dokter.`}
      state={
        open.length === 0 ? { kind: "empty", message: `Belum ada pasien yang check-in hari ini di ${d.queue.branchName}. Pasien masuk ke daftar ini setelah check-in di resepsionis.`, art: <HariTenangScene /> }
        : shown.length === 0 ? { kind: "filtered-empty", message: "Tidak ada pasien dengan status ini.", clearHref: "/pendampingan" }
        : { kind: "rows" }
      }
      sortLabel="Status intake"
      sort={open.length === 0 ? undefined : FILTERS.map((f) => ({ label: f.label, href: `/pendampingan?status=${f.key}`, active: f.key === filter, count: open.filter((v) => inFilter(v, f.key)).length }))}
    >
      <TableOrRows label="Pasien hari ini" rows={shown} rowKey={(v) => v.id}
        columns={[
          { id: "pasien", label: "Pasien", cell: (v) => <PersonCell {...person(v)} detail={v.patientMrn} /> },
          { id: "datang", label: "Datang", cell: (v) => <span className="tabular">{time(v.checkedInAt, d.tz)}</span> },
          { id: "status", label: "Status", cell: (v) => <>{status(v)}{guide(v) && <span className="mt-1 block text-xs text-muted-foreground">didampingi <PersonName name={guide(v)!} role="Beauty Consultant" /></span>}</> },
          { id: "aksi", label: "Aksi", numeric: true, cell: next },
        ]}
        row={(v) => (
          <WorkRow key={v.id} person {...person(v)} badge={status(v)}
            detail={<>{`${v.patientMrn} · datang ${time(v.checkedInAt, d.tz)}`}{guide(v) && <> · didampingi <PersonName name={guide(v)!} role="Beauty Consultant" /></>}</>}
            next={next(v)} />
        )} />
    </ListPage>
  );
}

export default function PendampinganPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Pendampingan" /><LoadingList rows={4} /></>}>
        <Body searchParams={searchParams} />
      </Suspense>
      <WorklistRefresh />
    </main>
  );
}
