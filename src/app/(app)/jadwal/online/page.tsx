// Booking Online Masuk (19 §2.3, UX-5 ▸ Online; HYG-NAV-2): online bookings of one branch for the next 30 days still waiting — for the DP
// (Menunggu DP) or for the desk's confirmation (Terjadwal) — soonest first. Reads appointments_window; a row is confirmed in place or
// opens the appointment's page. Bookings arrive from the clinic's public booking page (T-126).
import type { Metadata } from "next";
import { CalendarDays } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { JadwalKosongScene } from "../../../../components/art/scenes";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { TableOrRows } from "../../../../components/templates/rows";
import { ListPage } from "../../../../components/templates/templates";
import { SuccessNotice } from "../../../../components/ui/states";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import { PAYERS } from "../../kasir/labels";
import { WRITERS } from "../data";
import { CALENDAR_READERS, loadAppointments } from "../daftar/data";
import { onlineQueue } from "../daftar/model";
import { appointmentColumns, AppointmentRow } from "../daftar/view";
import { LapsedHolds } from "./lapsed";
import { AskBranch } from "../../pembelian/frame";

export const metadata: Metadata = { title: "Booking Online Masuk" };
type Q = { cabang?: string; hasil?: string };
const HEAD = { title: "Booking Online Masuk", subtitle: "Booking 30 hari ke depan yang menunggu DP atau konfirmasi." };

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadAppointments({ cabang: q.cabang, hari: "30", lapsed: true });
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage {...HEAD} state={{ kind: "permission", object: "booking online", roles: CALENDAR_READERS as Role[], role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage {...HEAD} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "choose") return <ListPage {...HEAD} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/jadwal/online" keep={q} ask="Cabang mana yang ingin dilihat?" about="Daftar ini dibaca per cabang." /></ListPage>;
  const rows = onlineQueue(p.cal.appointments);
  const row = { tz: p.branch.timezone, write: WRITERS.includes(p.role), pay: PAYERS.has(p.role), open: true, confirm: { ctx: p.ctx, branch: p.branch.id } };
  return (
    <>
    <WorklistRefresh />
    {q.hasil === "dikonfirmasi" && <div className="mb-4"><SuccessNotice message="Kedatangan dikonfirmasi. Janjinya ada di Kalender dan Daftar Reservasi." /></div>}
    <ListPage noun="booking"
      {...HEAD}
      secondary={[{ label: "Buka Daftar Reservasi", href: `/jadwal/daftar?cabang=${p.branch.id}&hari=30`, icon: <CalendarDays /> }]}
      branch={<BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal/online" />}
      state={rows.length === 0
        ? { kind: "empty", message: "Belum ada booking online yang menunggu. Booking dari halaman booking klinik muncul di sini untuk dikonfirmasi.", art: <JadwalKosongScene /> }
        : { kind: "rows" }}
    >
      <TableOrRows label="Booking online menunggu" from="40em" columns={appointmentColumns(row)} rows={rows} rowKey={(a) => a.id} row={(a) => <AppointmentRow key={a.id} a={a} {...row} />} />
    </ListPage>
    <LapsedHolds ctx={p.ctx} rows={p.lapsed} tz={p.branch.timezone} now={p.now} pay={PAYERS.has(p.role)} />
    </>
  );
}

export default function BookingOnlinePage({ searchParams }: { searchParams: Promise<Q> }) {
  return <Suspense fallback={<ListPage {...HEAD} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>;
}
