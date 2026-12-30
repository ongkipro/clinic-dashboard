// Daftar Tunggu (19 §2.3, UX-5 ▸ Tunggu, PR-81; HYG-NAV-2, T-099): patients waiting for a slot per service at one branch (waitlist_list),
// offered first. The desk adds an entry (Tambah ke Daftar Tunggu here for the roles that search patients, or Masukkan ke Daftar Tunggu from a full day in Buat Janji), books
// the patient (Buat Janji), calls about an offered slot (number, Salin Pesan) and books it (Ambil Slot Ini) or passes it on (Tidak Mau, FF-7) and
// removes an entry (Keluarkan). The database decides authority and the branch (waitlist_actor); no free text.
import type { Metadata } from "next";
import { CalendarDays } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { JadwalKosongScene } from "../../../../components/art/scenes";
import { BranchSelect } from "../../../../components/shell/branch-select";
import type { DataColumn } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage } from "../../../../components/templates/templates";
import { CopyText } from "../../../../components/ui/copy-text";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import type { WaitlistRow } from "../../../../modules/scheduling/waitlist/waitlist";
import { SEARCHERS } from "../data";
import { loadWaitlist } from "../daftar/data";
import { PatientNumber, reachColumn } from "../daftar/besok";
import { slotMessage, waitlistGroups, wishText } from "../daftar/model";
import { TwoLines } from "../daftar/view";
import { WaitlistAdd, WaitlistRowActions } from "../forms";
import { ZONE } from "../labels";
import { longAt } from "../terdampak/model";
import { AskBranch } from "../../pembelian/frame";

export const metadata: Metadata = { title: "Daftar Tunggu" };
type Q = { cabang?: string };
const HEAD = { title: "Daftar Tunggu", subtitle: "Pasien yang minta dikabari bila ada slot kosong. Slot yang tidak dijawab 30 menit pindah ke pasien berikutnya." };
// The branch's own clock and zone word ("1 Des 2026, 13.15 WIB").
const at = (iso: string, tz: string) =>
  `${new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz }).format(new Date(iso))} ${ZONE[tz] ?? ""}`.trim();

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadWaitlist(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage {...HEAD} state={{ kind: "permission", object: "daftar tunggu", page: "/jadwal/tunggu", role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage {...HEAD} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "choose") return <ListPage {...HEAD} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/jadwal/tunggu" keep={q} ask="Cabang mana yang ingin dilihat?" about="Daftar ini dibaca per cabang." /></ListPage>;
  const tz = p.branch.timezone;
  const rows = waitlistGroups(p.rows).flatMap((g) => g.rows).sort((a, b) => Number(b.state === "offered") - Number(a.state === "offered")); // who waits for an answer first, then per service
  const offered = rows.filter((r) => r.state === "offered").length; // the number of the menu (shell/counts.ts)
  const reach = reachColumn(p.role, p.contact);
  const search = SEARCHERS.includes(p.role);
  const service = (r: WaitlistRow) => p.services[r.item_id] ?? "Layanan nonaktif";
  const offer = (r: WaitlistRow) => r.offered_starts_at ? `Slot ${at(r.offered_starts_at, tz)}${r.offered_staff ? ` dengan ${r.offered_staff}` : ""}` : "";
  const asked = (r: WaitlistRow) => r.offered_at && `Ditawarkan ${at(r.offered_at, tz)}`;
  const number = (r: WaitlistRow) => <PatientNumber a={{ patientId: r.patient_id, patientName: r.patient_name }} contact={p.contact[r.patient_id]} />;
  const state = (r: WaitlistRow) => <StatusBadge tone={r.state === "offered" ? "warning" : "neutral"}>{r.state === "offered" ? "Ditawari slot" : "Menunggu"}</StatusBadge>;
  const actions = (r: WaitlistRow) => (
    <WaitlistRowActions ctx={p.ctx} entry={r.id} label={r.patient_name} offered={r.state === "offered" ? r.offered_appointment_id : null}
      bookings={r.state === "offered" ? p.live.filter((a) => a.patientId === r.patient_id && a.itemId === r.item_id).map((a) => ({ id: a.id, label: at(a.startsAt.toISOString(), tz) })) : []}
      bookHref={`/jadwal/baru?${new URLSearchParams({ cabang: p.branch.id, pasien: r.patient_id })}`}
      wish={{ days: r.wish_days, parts: r.wish_parts, staffId: r.wish_staff_id }} performers={p.performers}
      copy={r.offered_starts_at && <CopyText size="sm" label="Salin Pesan" name={`pesan untuk ${r.patient_name}`} text={slotMessage(p.branch.name, longAt(new Date(r.offered_starts_at), tz))} />} />
  );
  const columns: [DataColumn<WaitlistRow>, ...DataColumn<WaitlistRow>[]] = [
    { id: "pasien", label: "Pasien", cell: (r) => <PersonCell name={r.patient_name} detail={r.patient_mrn} /> },
    ...(reach ? [{ id: "nomor", label: reach, cell: number }] : []),
    { id: "layanan", label: "Layanan", cell: (r) => <TwoLines main={service(r)} sub={wishText(r)} /> },
    { id: "sejak", label: "Menunggu sejak", cell: (r) => <span className="tabular whitespace-nowrap">{at(r.created_at, tz)}</span> },
    { id: "status", label: "Status", cell: (r) => <div className="grid min-w-0 gap-1">{state(r)}{offer(r) && <span className="tabular text-xs text-muted-foreground">{offer(r)}</span>}{asked(r) && <span className="tabular text-xs text-muted-foreground">{asked(r)}</span>}</div> },
    { id: "aksi", label: "Aksi", numeric: true, cell: actions },
  ];
  return (
    <>
      <WorklistRefresh />
      <ListPage noun="pasien"
        {...HEAD}
        toolbar={(offered > 0 || !search) && <p className="m-0 text-sm text-muted-foreground">{[offered > 0 && `${offered} pasien ditawari slot dan belum menjawab.`, !search && "Untuk menambah pasien: buka Kalender, tekan Buat Janji, lalu pilih Masukkan ke Daftar Tunggu saat slotnya penuh."].filter(Boolean).join(" ")}</p>}
        actionSlot={search ? <WaitlistAdd ctx={p.ctx} branch={p.branch.id} services={p.bookable} performers={p.performers} /> : undefined}
        secondary={search ? [] : [{ label: "Buka Kalender", href: `/jadwal?cabang=${p.branch.id}`, icon: <CalendarDays /> }]}
        branch={p.others
          ? <p className="m-0 min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{`Daftar tunggu ${p.branch.name}, cabang yang sedang aktif. `}<Link href="/saya/cabang" className="font-medium text-primary underline underline-offset-2">Ganti Cabang</Link></p>
          : <BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal/tunggu" />}
        state={rows.length === 0 ? { kind: "empty", message: "Belum ada pasien di daftar tunggu cabang ini.", art: <JadwalKosongScene /> } : { kind: "rows" }}
      >
        <TableOrRows label="Pasien menunggu" from="64em" columns={columns} rows={rows} rowKey={(r) => r.id} row={(r) => (
          <WorkRow key={r.id} person name={r.patient_name} badge={state(r)} detail={[r.patient_mrn, service(r), wishText(r), `sejak ${at(r.created_at, tz)}`, offer(r), asked(r)].filter(Boolean).join(" · ")} next={actions(r)}>{reach && number(r)}</WorkRow>
        )} />
      </ListPage>
    </>
  );
}

export default function DaftarTungguPage({ searchParams }: { searchParams: Promise<Q> }) {
  return <Suspense fallback={<ListPage {...HEAD} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>;
}
