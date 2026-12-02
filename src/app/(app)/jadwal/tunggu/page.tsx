// Daftar Tunggu (19 §2.3, UX-5 ▸ Tunggu, PR-81; HYG-NAV-2, T-099): patients waiting for a slot per service at one branch (waitlist_list),
// offered first. The desk adds an entry (Tambah ke Daftar Tunggu here, or Masukkan ke Daftar Tunggu from a full day in Buat Janji), books
// the patient (Buat Janji), records the outcome of an offered slot (Pasien setuju with the patient's own booking, or Pasien menolak) and
// removes an entry (Keluarkan). The database decides authority and the branch (waitlist_actor); no free text.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { BlockedState, LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { SEARCHERS } from "../data";
import { loadWaitlist } from "../daftar/data";
import { waitlistGroups } from "../daftar/model";
import { Chips, Empty, Main, muted, Segments } from "../daftar/view";
import { WaitlistAdd, WaitlistRowActions } from "../forms";
import { ZONE } from "../labels";

export const metadata: Metadata = { title: "Daftar Tunggu — Clinic Dashboard" };
type Q = { cabang?: string };
// The branch's own clock and zone word ("1 Des 2026, 13.15 WIB").
const at = (iso: string, tz: string) =>
  `${new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz }).format(new Date(iso))} ${ZONE[tz] ?? ""}`.trim();

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadWaitlist(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <Main><PageTitle title="Daftar Tunggu" /><PermissionState object="daftar tunggu" /></Main>;
  if (p.kind === "no-branch") return <Main><PageTitle title="Daftar Tunggu" /><BlockedState reason="Belum ada cabang aktif" unblock="Pilih cabang di Saya › Ganti Cabang" /></Main>;
  const tz = p.branch.timezone;
  const groups = waitlistGroups(p.rows);
  const bookings = (patientId: string, itemId: string) =>
    p.live.filter((a) => a.patientId === patientId && a.itemId === itemId).map((a) => ({ id: a.id, label: at(a.startsAt.toISOString(), tz) }));
  return (
    <Main>
      <PageTitle title="Daftar Tunggu" subtitle="Pasien yang minta dikabari bila ada slot kosong untuk layanan di cabang ini." />
      <Segments active="tunggu" cabang={p.branch.id} waitlist />
      {p.branches.length > 1 && <Chips label="Cabang" items={p.branches.map((b) => ({ label: b.name, href: `/jadwal/tunggu?cabang=${b.id}`, active: b.id === p.branch.id }))} />}
      <WaitlistAdd ctx={p.ctx} branch={p.branch.id} services={p.bookable} search={SEARCHERS.includes(p.role)} />
      {groups.length === 0 ? <Empty message="Belum ada pasien di daftar tunggu cabang ini." /> : groups.map((g, i) => (
        <section key={g.itemId} aria-labelledby={`layanan-${i}`} className="grid min-w-0 gap-2">
          <h2 id={`layanan-${i}`} className="m-0 text-base font-semibold text-foreground">{p.services[g.itemId] ?? "Layanan tidak aktif"} <span className="font-normal text-[var(--label-2)]">({g.rows.length})</span></h2>
          <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
            {g.rows.map((r) => (
              <li key={r.id} data-entry={r.id} className="grid min-w-0 gap-1 rounded-[var(--radius-group)] border border-[var(--separator)] bg-card p-3 shadow-xs">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <strong className="[overflow-wrap:anywhere]">{r.patient_name}</strong><span className={muted}>{`· ${r.patient_mrn}`}</span>
                  <StatusBadge tone={r.state === "offered" ? "warning" : "neutral"}>{r.state === "offered" ? "Ditawari slot" : "Menunggu"}</StatusBadge>
                </div>
                <span className={muted}>{`Menunggu sejak ${at(r.created_at, tz)}${r.offered_starts_at ? ` · slot ditawarkan ${at(r.offered_starts_at, tz)}` : ""}`}</span>
                <WaitlistRowActions ctx={p.ctx} entry={r.id} label={r.patient_name} offered={r.state === "offered" ? r.offered_appointment_id : null}
                  bookings={r.state === "offered" ? bookings(r.patient_id, r.item_id) : []} bookHref={`/jadwal?${new URLSearchParams({ cabang: p.branch.id, pasien: r.patient_id })}`} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Main>
  );
}

export default function DaftarTungguPage({ searchParams }: { searchParams: Promise<Q> }) {
  return <Suspense fallback={<Main><PageTitle title="Daftar Tunggu" /><LoadingList rows={4} label="Memuat daftar tunggu" /></Main>}><Body searchParams={searchParams} /></Suspense>;
}
