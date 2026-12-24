// Daftar Tunggu (19 §2.3, UX-5 ▸ Tunggu, PR-81; HYG-NAV-2, T-099): patients waiting for a slot per service at one branch (waitlist_list),
// offered first. The desk adds an entry (Tambah ke Daftar Tunggu here for the roles that search patients, or Masukkan ke Daftar Tunggu from a full day in Buat Janji), books
// the patient (Buat Janji), records the outcome of an offered slot (Pasien setuju with the patient's own booking, or Pasien menolak) and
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
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { WaitlistRow } from "../../../../modules/scheduling/waitlist/waitlist";
import { SEARCHERS } from "../data";
import { loadWaitlist } from "../daftar/data";
import { waitlistGroups } from "../daftar/model";
import { segments } from "../daftar/view";
import { WaitlistAdd, WaitlistRowActions } from "../forms";
import { ZONE } from "../labels";

export const metadata: Metadata = { title: "Daftar Tunggu" };
type Q = { cabang?: string };
const HEAD = { title: "Daftar Tunggu", subtitle: "Pasien yang minta dikabari bila ada slot kosong." };
// The branch's own clock and zone word ("1 Des 2026, 13.15 WIB").
const at = (iso: string, tz: string) =>
  `${new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz }).format(new Date(iso))} ${ZONE[tz] ?? ""}`.trim();

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadWaitlist(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage {...HEAD} state={{ kind: "permission", object: "daftar tunggu", page: "/jadwal/tunggu", role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage {...HEAD} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  const tz = p.branch.timezone;
  const rows = waitlistGroups(p.rows).flatMap((g) => g.rows); // the patients of one service stand together
  const search = SEARCHERS.includes(p.role);
  const service = (r: WaitlistRow) => p.services[r.item_id] ?? "Layanan nonaktif";
  const offer = (r: WaitlistRow) => r.offered_starts_at ? `Slot ${at(r.offered_starts_at, tz)}` : "";
  const state = (r: WaitlistRow) => <StatusBadge tone={r.state === "offered" ? "warning" : "neutral"}>{r.state === "offered" ? "Ditawari slot" : "Menunggu"}</StatusBadge>;
  const actions = (r: WaitlistRow) => (
    <WaitlistRowActions ctx={p.ctx} entry={r.id} label={r.patient_name} offered={r.state === "offered" ? r.offered_appointment_id : null}
      bookings={r.state === "offered" ? p.live.filter((a) => a.patientId === r.patient_id && a.itemId === r.item_id).map((a) => ({ id: a.id, label: at(a.startsAt.toISOString(), tz) })) : []}
      bookHref={`/jadwal/baru?${new URLSearchParams({ cabang: p.branch.id, pasien: r.patient_id })}`} />
  );
  const columns: [DataColumn<WaitlistRow>, ...DataColumn<WaitlistRow>[]] = [
    { id: "pasien", label: "Pasien", cell: (r) => <PersonCell name={r.patient_name} detail={r.patient_mrn} /> },
    { id: "layanan", label: "Layanan", cell: service },
    { id: "sejak", label: "Menunggu sejak", cell: (r) => <span className="tabular">{at(r.created_at, tz)}</span> },
    { id: "status", label: "Status", cell: (r) => <div className="grid min-w-0 gap-1">{state(r)}{offer(r) && <span className="tabular text-xs text-muted-foreground">{offer(r)}</span>}</div> },
    { id: "aksi", label: "Aksi", numeric: true, cell: actions },
  ];
  return (
    <ListPage
      {...HEAD}
      toolbar={!search && <p className="m-0 text-sm text-muted-foreground">Untuk menambah pasien: buka Kalender, tekan Buat Janji, lalu pilih Masukkan ke Daftar Tunggu saat slotnya penuh.</p>}
      actionSlot={search ? <WaitlistAdd ctx={p.ctx} branch={p.branch.id} services={p.bookable} /> : undefined}
      secondary={search ? [] : [{ label: "Buka Kalender", href: `/jadwal?cabang=${p.branch.id}`, icon: <CalendarDays /> }]}
      tabs={segments({ active: "tunggu", role: p.role, cabang: p.branch.id, waitlist: true })}
      tabsLabel="Bagian jadwal"
      branch={p.others
        ? <p className="m-0 min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{`Daftar tunggu ${p.branch.name}, cabang yang sedang aktif. `}<Link href="/saya/cabang" className="font-medium text-primary underline underline-offset-2">Ganti Cabang</Link></p>
        : <BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal/tunggu" />}
      state={rows.length === 0 ? { kind: "empty", message: "Belum ada pasien di daftar tunggu cabang ini.", art: <JadwalKosongScene /> } : { kind: "rows" }}
    >
      <TableOrRows label="Pasien menunggu" from="48em" columns={columns} rows={rows} rowKey={(r) => r.id} row={(r) => (
        <WorkRow key={r.id} person name={r.patient_name} badge={state(r)} detail={[r.patient_mrn, service(r), `sejak ${at(r.created_at, tz)}`, offer(r)].filter(Boolean).join(" · ")} next={actions(r)} />
      )} />
    </ListPage>
  );
}

export default function DaftarTungguPage({ searchParams }: { searchParams: Promise<Q> }) {
  return <Suspense fallback={<ListPage {...HEAD} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>;
}
