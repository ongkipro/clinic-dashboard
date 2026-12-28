// Pendampingan (UX-7 list, 19:86, PR-9; T-051): the BC's patients of today at the active branch, with the
// state for the BC (stage.ts: to talk over, not started, draft, at the doctor, done) and the BC Pembimbing. What waits for the BC stands first;
// the status filter has the same states with their counts and a filtered-empty reset. BC only.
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
import { loadQueue } from "./data";
import { ZONE } from "../jadwal/labels";
import { cameFor } from "../pemeriksaan/came-for";
import { RowLink } from "../pemeriksaan/row-link";
import { NoBranch } from "../ruang/no-branch";
import { STAGE } from "./labels";
import { type Stage, stageOf, stageOrder } from "./stage";

export const metadata: Metadata = { title: "Pendampingan" };

const FILTERS = [{ key: "semua", label: "Semua" }, ...(["diskusi", "belum", "draf", "terkirim", "selesai"] as const).map((key) => ({ key, label: STAGE[key].label }))];
const STEP: Partial<Record<Stage, string>> = { diskusi: "Diskusikan", belum: "Mulai", draf: "Lanjutkan" };
// The branch's own clock and zone word ("08.15 WIB").
const time = (d: Date, tz: string) => `${new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz }).format(d)} ${ZONE[tz] ?? ""}`.trim();

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const filter = typeof q.status === "string" && FILTERS.some((f) => f.key === q.status) ? q.status : "semua";
  const d = await loadQueue();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Pendampingan" state={{ kind: "permission", object: "pendampingan", page: "/pendampingan", role: d.role }} />;
  if (d.kind === "no-branch") return <NoBranch title="Pendampingan" />;
  const open = stageOrder(d.queue.visits.filter((v) => !v.closed), d.choosing);
  const inFilter = (v: (typeof open)[number], key: string) => key === "semua" || stageOf(v, d.choosing) === key;
  const shown = open.filter((v) => inFilter(v, filter));
  type Visit = (typeof shown)[number];
  const person = (v: Visit) => ({ name: v.patientName, href: `/pendampingan/${v.id}` });
  // Within "Di dokter" the row says whether the doctor has begun.
  const status = (v: Visit) => { const st = stageOf(v, d.choosing); if (d.choosing === null && v.doctor === "done") return <StatusBadge tone="warning">Belum pasti</StatusBadge>; return <StatusBadge tone={STAGE[st].tone}>{st === "terkirim" ? (v.doctor === "in_progress" ? "Sedang diperiksa dokter" : "Menunggu dokter") : STAGE[st].label}</StatusBadge>; };
  // the BC Pembimbing only when it is another BC (on the BC's own queue it would name herself on every row)
  const guide = (v: Visit) => (v.authorName && v.authorId !== d.staffId ? v.authorName : null);
  const next = (v: Visit) => <RowLink href={`/pendampingan/${v.id}`} name={v.patientName} step={STEP[stageOf(v, d.choosing)]} />;
  return (
    <ListPage noun="pasien"
      as="section"
      title="Pendampingan"
      subtitle={d.choosing === null ? "Daftar pasien yang masih harus memilih belum bisa dibaca, jadi sebagian status belum pasti. Muat ulang halaman." : "Pasien hari ini. Yang menunggu Anda ada di atas."}
      state={
        open.length === 0 ? { kind: "empty", message: `Belum ada pasien yang check-in hari ini di ${d.queue.branchName}. Pasien masuk ke daftar ini setelah check-in di front office.`, art: <HariTenangScene /> }
        : shown.length === 0 ? { kind: "filtered-empty", message: "Tidak ada pasien dengan status ini.", clearHref: "/pendampingan" }
        : { kind: "rows" }
      }
      sortLabel="Status"
      sort={open.length === 0 ? undefined : FILTERS.map((f) => ({ label: f.label, href: `/pendampingan?status=${f.key}`, active: f.key === filter, count: open.filter((v) => inFilter(v, f.key)).length }))}
    >
      <TableOrRows label="Pasien hari ini" rows={shown} rowKey={(v) => v.id}
        columns={[
          { id: "pasien", label: "Pasien", cell: (v) => <PersonCell {...person(v)} detail={<>{v.patientMrn}{cameFor(v) && <span className="block text-foreground">{cameFor(v)}</span>}</>} /> },
          { id: "datang", label: "Datang", cell: (v) => <span className="tabular whitespace-nowrap">{time(v.checkedInAt, d.tz)}</span> },
          { id: "status", label: "Status", cell: (v) => <>{status(v)}{guide(v) && <span className="mt-1 block text-xs text-muted-foreground">didampingi <PersonName name={guide(v)!} role="Beauty Consultant" /></span>}</> },
          { id: "aksi", label: "Aksi", numeric: true, cell: next },
        ]}
        row={(v) => (
          <WorkRow key={v.id} person {...person(v)} badge={status(v)}
            detail={<>{cameFor(v) && <span className="block text-foreground">{cameFor(v)}</span>}{`${v.patientMrn} · datang ${time(v.checkedInAt, d.tz)}`}{guide(v) && <> · didampingi <PersonName name={guide(v)!} role="Beauty Consultant" /></>}</>}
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
