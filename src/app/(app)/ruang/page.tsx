// Ruang (UX-9, 19:102; T-064): today's visits at the active branch with treatment items. Open visits first, in the order of Pasien berikutnya
// (order.ts roomOrder): under treatment, ready to start, still waiting for something, treated but not closed. They are
// grouped by room (an execution's room, else the appointment's treatment room), the room of the first patient first; who has none yet stands in a card over the row.
// Each room is a card, beside each other on a wide page, each row: patient, what the start still waits for, allergy badge, treatments and the step in words with a thin bar, the ten steps open in place (visit-track/visit-line.tsx); blocked visits stay listed with their blocker.
// The nurse and the therapist start here: their own figures stand on top (own-figures.tsx).
// Closed visits are one line each under "Selesai". Doctor, nurse, therapist.
import { cn } from "cn";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { HariTenangScene } from "../../../components/art/scenes";
import { PersonCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { ListPage, PageTitle, RowList } from "../../../components/templates/templates";
import { Disclosure } from "../../../components/ui/disclosure";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../components/ui/worklist-refresh";
import { OneVisitOpen, VisitLine, VisitMore } from "../../../components/visit-track/visit-line";
import { VisitTrack } from "../../../components/visit-track/visit-track";
import type { RoomVisit, Waits } from "../../../modules/treatment/treatment";
import { isNegated, noAllergySaid } from "../pemeriksaan/labels";
import { ChecksToday } from "../cek-online/today";
import { waitMinutes, waitText } from "../pemeriksaan/worklist";
import { RowLink } from "../pemeriksaan/row-link";
import { CLINICAL_CARD } from "../pemeriksaan/section";
import { NotesDue } from "./record-sections";
import { RunningBoard } from "./running";
import { withChoice } from "./record-text";
import { track } from "./track";
import { activeZone } from "../active-zone";
import { clockAt } from "../branch-time";
import { loadList } from "./data";
import { BACKUP_LIST } from "../daftar-cadangan/link";
import { REPORT_DEVICE } from "../logbook/alat/link";
import { CLINICAL_CONTROL, STAGE_LABEL, STATE_LABEL } from "./labels";
import { NoBranch } from "./no-branch";
import { finished as allDone, isReady, isWaiting, nothingLeft, roomOrder, waitWords } from "./order";
import { loadOwn, OwnFiguresRow } from "./own-figures";

export const metadata: Metadata = { title: "Ruang Tindakan" };

const TITLE = "Ruang Tindakan";
const NO_ROOM = "Ruang belum ditentukan";
const FINISHED = "Tindakan sudah selesai";

// Whether a patient with nothing started can start now, or the step still missing in a word; null when the start rule could not be read.
function readiness(v: RoomVisit, waits: Waits | null): { tone: StatusTone; label: string } | null {
  if (!isWaiting(v) || !waits?.has(v.visit_id)) return null;
  if (isReady(v, waits)) return { tone: "success", label: "Siap dimulai" };
  const still = waitWords(withChoice(waits.get(v.visit_id)!, v.steps));
  return { tone: "neutral", label: nothingLeft(v, waits) ? `Tidak dikerjakan hari ini: ${still}` : still ? `Belum siap: ${still}` : "Belum siap" };
}

function VisitRow({ v, now, tz, waits, allergies, answer }: { v: RoomVisit; now: string; tz: string; waits: Waits | null; allergies: string[]; answer?: string }) {
  const start = readiness(v, waits);
  const t = track(v, isWaiting(v) ? withChoice(waits?.get(v.visit_id) ?? [], v.steps) : [], waits !== null && isReady(v, waits));
  const running = v.items.some((i) => i.execution && i.execution.state !== "finished");
  return (
    <WorkRow person name={v.patient_name} href={`/ruang/${v.visit_id}`}
      badge={<>
        {/* The words of Antrean Dokter: red with the count, or that every answer only says "no" (a count would read as an allergy). */}
        {allergies.length === 0 && answer && answer !== "recorded" && <StatusBadge tone={answer === "none" ? "neutral" : "warning"} className="max-w-full whitespace-normal text-left">{noAllergySaid(answer)}</StatusBadge>}
        {allergies.length > 0 && (allergies.every(isNegated)
          ? <StatusBadge tone="neutral">Alergi: tidak ada</StatusBadge>
          : <StatusBadge tone="danger">{`${allergies.length} catatan alergi`}</StatusBadge>)}
        {start && <StatusBadge tone={start.tone}>{start.label}</StatusBadge>}
      </>}
      detail={[v.patient_mrn, v.taken_by && `petugas ${v.taken_by}`, `datang ${clockAt(v.checked_in_at, tz)}`, isWaiting(v) ? waitText(waitMinutes(v.checked_in_at, now)) : ""].filter(Boolean).join(" · ")}
      mid={<VisitLine id={v.visit_id} name={v.patient_name} at={t.at} states={t.states} note={t.blocker ?? (t.at === "Selesai" && !v.closed ? "Tinggal ditutup" : null)} tone={t.blocker ? "danger" : "plain"} />}
      next={<RowLink href={`/ruang/${v.visit_id}`} name={v.patient_name} step={running ? "Lanjutkan" : start?.tone === "success" ? "Mulai" : undefined} className={`${CLINICAL_CONTROL} px-5`} />}>
      <ul aria-label={`Tindakan ${v.patient_name}`} className="m-0 grid min-w-0 list-none gap-1 p-0">
        {v.items.map((i) => (
          <li key={i.plan_item_id} className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
            <span className="[overflow-wrap:anywhere]">{i.name}</span>
            {i.execution
              ? <StatusBadge tone={i.execution.state === "finished" ? "success" : "warning"}>
                  {i.execution.state === "finished" ? STATE_LABEL.finished : `${STATE_LABEL[i.execution.state]} · ${STAGE_LABEL[i.execution.stage]}`}
                </StatusBadge>
              : !start && <StatusBadge tone="neutral">{nothingLeft(v, waits) ? "Tidak dikerjakan hari ini" : "Belum dimulai"}</StatusBadge>}
          </li>
        ))}
      </ul>
      <VisitMore id={v.visit_id}>{t.blocker ? <VisitTrack states={t.states} blocker={t.blocker} /> : <VisitTrack states={t.states} />}</VisitMore>
    </WorkRow>
  );
}

// `wide`: the card has the whole row, so from t5 its patients stand two beside each other, with one line between them.
function RoomCard({ name, count, wide, children }: { name: string; count: number; wide: boolean; children: React.ReactNode }) {
  return (
    <section aria-label={name} className={cn(CLINICAL_CARD, wide && count > 1 && "@t5/page:[&_[data-slot=row-list]]:grid-cols-2 @t5/page:[&_[data-slot=row-list]>*:nth-child(even)]:border-l @t5/page:[&_[data-slot=row-list]>*:nth-child(odd):nth-last-child(2)]:border-b-0")}>
      <div className="grid min-w-0 gap-1">
        <h2 className="m-0 text-base font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">{name}</h2>
        <p className="m-0 text-xs text-muted-foreground">{`${count} pasien`}</p>
      </div>
      <RowList label={`Pasien di ${name}`}>{children}</RowList>
    </section>
  );
}

// "Tugas saya": who treats, assists or supervises, who was set for the patient, or who is booked for the appointment (0238 treatment_room_list).
async function Body({ searchParams }: { searchParams: Promise<{ tampil?: string }> }) {
  const mine = (await searchParams).tampil === "saya";
  // what runs and the unsigned notes stand above the rooms, so they are read with the list: arriving later they would push it down
  const [d, own, board, due] = await Promise.all([loadList(), loadOwn(), RunningBoard(), NotesDue()]);
  const tz = await activeZone();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "ruang tindakan", page: "/ruang", role: d.role }} />;
  if (d.kind === "no-branch") return <NoBranch title={TITLE} />;
  const { now, branch_name } = d.list;
  const visits = mine ? d.list.visits.filter((v) => v.mine) : d.list.visits;
  const open = roomOrder(visits.filter((v) => !v.closed), d.waits);
  const closed = visits.filter((v) => v.closed);
  // A Map keeps the order of insertion: the room of the first patient comes first.
  const rooms = new Map<string, { name: string; visits: RoomVisit[] }>();
  // who is finished and never had a room waits for no room any more
  const finished = (v: RoomVisit) => !v.room && allDone(v, d.waits);
  for (const v of open.filter((x) => !finished(x))) {
    const k = v.room?.id ?? "";
    const g = rooms.get(k) ?? { name: v.room?.name ?? NO_ROOM, visits: [] };
    g.visits.push(v);
    rooms.set(k, g);
  }
  const rows = (list: RoomVisit[]) => list.map((v) => <VisitRow key={v.visit_id} v={v} now={now} tz={tz} waits={d.waits} allergies={d.allergies?.get(v.visit_id) ?? []} answer={d.answers?.get(v.visit_id)} />);
  const named = [...rooms].filter(([k]) => k), none = rooms.get("")?.visits ?? [], over = open.filter(finished);
  const first = [...rooms.keys()][0] !== ""; // a room comes first
  const noRoom = none.length > 0 && <RoomCard name={NO_ROOM} count={none.length} wide>{rows(none)}</RoomCard>;
  const done = (v: RoomVisit) => v.items.map((i) => (i.execution ? i.name : `${i.name} (tidak dilakukan)`)).join(", ");
  return (
    // one visit track open at a time, over all room cards
    <OneVisitOpen>
    {/* the line about online checks stands under the title and arrives with the page, so the title never moves (AU-people-settings-2) */}
    <ListPage as="section" title={TITLE} figures={<ChecksToday />} secondary={[REPORT_DEVICE, BACKUP_LIST]} subtitle="Pasien dengan tindakan hari ini. Yang bisa dimulai ada di atas."
      tabsLabel="Pasien yang ditampilkan" tabs={[{ label: "Semua pasien", href: "/ruang", active: !mine }, { label: "Tugas saya", href: "/ruang?tampil=saya", active: mine }]}
      toolbar={<div className="grid min-w-0 gap-4 empty:hidden">{own && <OwnFiguresRow own={own} visits={d.list.visits} waits={d.waits} tz={tz} />}{board}{due}</div>}
      state={visits.length === 0 && mine ? { kind: "empty", message: "Belum ada pasien untuk Anda hari ini. Petugas dipilih di Ceklis Tindakan pasien.", action: "Lihat Semua Pasien", actionHref: "/ruang" } : visits.length === 0 ? { kind: "empty", message: `Belum ada pasien dengan tindakan hari ini di ${branch_name}.`, art: <HariTenangScene /> } : { kind: "rows" }}>
      {open.length === 0 && <p role="status" className="m-0 text-sm text-muted-foreground">Tidak ada pasien yang menunggu tindakan.</p>}
      {open.length > 0 && d.allergies === null && <p role="status" className="m-0 text-sm text-warning">Catatan alergi belum bisa dibaca. Tanyakan ke pasien sebelum mulai.</p>}
      {/* Rooms beside each other: two from t3, three from t5. Who has no room yet is no room: that card takes the row, its patients in columns, before the
          rooms only when the first patient is there. */}
      {!first && noRoom}
      {named.length > 0 && <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4", named.length > 1 && "@t3/page:grid-cols-2 @t3/page:@max-t5/page:[&>:last-child:nth-child(odd)]:col-span-2", named.length > 2 && named.length !== 4 && "@t5/page:grid-cols-3")}>
        {named.map(([k, g]) => <RoomCard key={k} name={g.name} count={g.visits.length} wide={named.length === 1}>{rows(g.visits)}</RoomCard>)}
      </div>}
      {first && noRoom}
      {over.length > 0 && <RoomCard name={FINISHED} count={over.length} wide>{rows(over)}</RoomCard>}
      {closed.length > 0 && (
        <Disclosure summary="Selesai" count={closed.length} tone="heading" id="selesai" open={open.length === 0} className="rounded-[var(--radius-group)] border border-border bg-card px-[16px] py-2 [--target:var(--target-clinical)] @t4/page:px-[24px]">
          <div className="min-w-0 pt-1 pb-3">
          <TableOrRows label="Selesai" rows={closed} rowKey={(v) => v.visit_id}
            columns={[
              { id: "pasien", label: "Pasien", cell: (v) => <PersonCell name={v.patient_name} detail={v.patient_mrn} href={`/ruang/${v.visit_id}`} /> },
              { id: "tindakan", label: "Tindakan", fill: true, cell: done },
              { id: "ruang", label: "Ruang", cell: (v) => v.room?.name ?? "Belum ditentukan" },
              { id: "aksi", label: "Aksi", numeric: true, cell: (v) => <RowLink href={`/ruang/${v.visit_id}`} name={v.patient_name} className={CLINICAL_CONTROL} /> },
            ]}
            row={(v) => <WorkRow key={v.visit_id} person name={v.patient_name} href={`/ruang/${v.visit_id}`} detail={[v.patient_mrn, v.room?.name, done(v)].filter(Boolean).join(" · ")} />} />
          </div>
        </Disclosure>
      )}
    </ListPage>
    </OneVisitOpen>
  );
}

export default function RuangPage({ searchParams }: { searchParams: Promise<{ tampil?: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} /></>}>
        <Body searchParams={searchParams} />
      </Suspense>
      <WorklistRefresh />
    </main>
  );
}
