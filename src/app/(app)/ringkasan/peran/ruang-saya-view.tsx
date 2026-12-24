// Ruang Saya (UX-60, 19 §2.1; T-107 UI slice): the nurse/therapist home — jadwal ruang hari ini, pasien berikutnya
// (sudah datang), komisi saya bulan ini. Presentational and server-compatible (no hooks, no client state): every widget
// renders exactly what the page passes in (ruang-saya/page.tsx wires the readers); this file reads nothing itself.
// No clinical content (PR-33): a slot carries identity, time, the catalog service name and a status line only (the
// step a patient still waits for, in a word) — no note, dose or finding. "Belum tersedia" (no evidence) is never shown as zero.
import Link from "next/link";
import { KpiCard, KpiGrid } from "../../../../components/dashboard/kpi-card";
import { DashboardHeader, DashboardPage } from "../../../../components/dashboard/page";
import { CardNote, SectionCard } from "../../../../components/dashboard/section-card";
import { BlockedState, LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";
import { CardRows } from "./parts";

// One widget's evidence. "unavailable" = the source cannot answer yet (reader missing, period not computable); it
// is a different thing from an answer of zero / none, which is { kind: "ok" } with an empty value.
export type Widget<T> =
  | { kind: "ok"; data: T }
  | { kind: "loading" }
  | { kind: "unavailable"; reason: string; unblock: string } // rendered as "{reason}. {unblock}."; state only what is true, promise no workflow
  | { kind: "error"; message: string; retryHref: string }
  | { kind: "permission"; object: string };

export type RoomSlot = {
  id: string;
  href: string; // drill-down to the source page, chosen by the caller (e.g. the visit in Ruang, or the day in Jadwal)
  at: string; // ISO instant: appointment start or check-in
  atLabel?: string; // e.g. "datang" before a check-in time
  patientName: string;
  patientMrn: string;
  serviceName: string; // catalog name(s), as on the Jadwal calendar and in Ruang
  mine?: boolean; // the reader's own patient ("Tugas saya" of Ruang)
  status?: { tone: StatusTone; label: string };
  done?: boolean; // the visit or its treatments are finished; not the badge's colour: "Siap dimulai" is green too
};

export type RoomGroup = { key: string; roomName: string; slots: RoomSlot[] }; // in display order

export type OwnCommission = {
  month: string; // YYYY-MM
  amount: number; // integer rupiah
  basis: string; // what the figure counts, from the KPI dictionary (K17), written by the caller
  href?: string; // only when the acting role may open the source records
};

// The next booking of the branch today: a patient who has not arrived, so it is a card apart from "Pasien berikutnya" and says so.
export type NextBooking = { at: string; patientName: string; serviceName: string; href: string };

export type RuangSayaViewProps = {
  branchName: string;
  today: string; // YYYY-MM-DD, branch-local
  timeZone: string; // the branch's IANA zone
  schedule: Widget<RoomGroup[]>; // today's room visits grouped by room (UX-9)
  nextPatient: Widget<RoomSlot | null>; // null = no checked-in patient waits for treatment
  booking: Widget<NextBooking | null>; // null = nobody is booked for later today
  commission: Widget<OwnCommission>;
};

function NotOk({ w }: { w: Exclude<Widget<unknown>, { kind: "ok" }> }) {
  switch (w.kind) {
    case "loading":
      return <LoadingList rows={2} />;
    case "unavailable":
      return <BlockedState reason={w.reason} unblock={w.unblock} />;
    case "error":
      return (
        <div role="alert" className="grid gap-2">
          <p className="m-0 text-sm text-destructive">{w.message}</p>
          <Link href={w.retryHref} className="inline-flex min-h-[var(--target)] items-center self-start text-sm font-semibold text-primary">
            Coba Lagi
          </Link>
        </div>
      );
    case "permission":
      return <PermissionState object={w.object} page="/ringkasan/peran" />;
  }
}

// Why a widget has no figure, for the KPI card that keeps its place ("Belum tersedia" + reason). Only called for a widget that is not ok.
function why(w: Widget<unknown>): string | undefined {
  switch (w.kind) {
    case "ok": return undefined;
    case "loading": return "Sedang dimuat";
    case "unavailable": return `${w.reason}. ${w.unblock}.`;
    case "error": return w.message;
    case "permission": return `Anda tidak memiliki akses ke ${w.object}.`;
  }
}

const ZONE: Record<string, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };

export function RuangSayaView(p: RuangSayaViewProps) {
  const fmt = new Intl.DateTimeFormat("id-ID", { timeStyle: "short", timeZone: p.timeZone });
  const time = { format: (d: Date) => `${fmt.format(d)}${ZONE[p.timeZone] ? ` ${ZONE[p.timeZone]}` : ""}` }; // "13.15 WIB"
  const day = new Intl.DateTimeFormat("id-ID", { dateStyle: "full", timeZone: "UTC" }).format(new Date(`${p.today}T12:00:00Z`));
  const facts = (s: RoomSlot) => `${s.patientMrn} · ${s.atLabel ? `${s.atLabel} ` : ""}${time.format(new Date(s.at))} · ${s.serviceName}`;
  const c = p.commission;
  // Integer rupiah only (11); anything else is not evidence and must not print as a number.
  const badAmount = c.kind === "ok" && !Number.isSafeInteger(c.data.amount);
  const slots = p.schedule.kind === "ok" ? p.schedule.data.flatMap((g) => g.slots) : [];
  const waiting = slots.filter((s) => !s.done).length;
  const n = p.nextPatient.kind === "ok" ? p.nextPatient.data : null;
  const b = p.booking.kind === "ok" ? p.booking.data : null;
  // the schedule card below says its own error; the others have only their KPI card, so their "Coba Lagi" stands under the row
  const retry = [p.nextPatient, p.booking, c].find((w) => w.kind === "error");

  return (
    <DashboardPage as="div">
      <DashboardHeader title="Ruang Saya" scope={`${p.branchName} · ${day}`} />
      <KpiGrid label="Hari ini" cols={4}>
        <KpiCard id="jadwal" label="Jadwal ruang hari ini" href="#ruang-saya-jadwal" value={p.schedule.kind === "ok" ? String(slots.length) : undefined} unavailable={why(p.schedule)}
          note={slots.length === 0 ? "Belum ada pasien" : waiting === 0 ? "Semua selesai" : `${waiting} belum selesai`} />
        <KpiCard id="berikutnya" label="Pasien berikutnya" href={n?.href} value={p.nextPatient.kind !== "ok" ? undefined : n ? time.format(new Date(n.at)) : "Tidak ada"} unavailable={why(p.nextPatient)}
          note={n ? `${n.atLabel ? `${n.atLabel} ` : ""}${n.patientName} · ${n.patientMrn} · ${n.serviceName}` : "Tidak ada pasien yang menunggu tindakan."} />
        <KpiCard id="janji" label="Janji berikutnya" href={b?.href} value={p.booking.kind !== "ok" ? undefined : b ? time.format(new Date(b.at)) : "Tidak ada"} unavailable={why(p.booking)}
          note={b ? `${b.patientName} · ${b.serviceName}. Belum datang.` : "Tidak ada janji lagi hari ini."} />
        <KpiCard id="komisi" label="Komisi saya bulan ini" href={c.kind === "ok" ? c.data.href : undefined}
          value={c.kind === "ok" && !badAmount ? new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(c.data.amount).replace(/\s/g, "") : undefined}
          unavailable={badAmount ? "Nilai komisi tidak dapat ditampilkan." : why(c)}
          note={c.kind === "ok" ? `${new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${c.data.month}-01T00:00:00Z`))}. ${c.data.basis}` : undefined} />
      </KpiGrid>
      {retry?.kind === "error" && (
        <Link href={retry.retryHref} className="inline-flex min-h-[var(--target)] items-center justify-self-start text-sm font-semibold text-primary">Coba Lagi</Link>
      )}

      <SectionCard id="ruang-saya-jadwal" title="Jadwal per ruang" description="Kunjungan yang datang atau selesai hari ini"
        link={slots.length > 0 ? { href: "/ruang?tampil=saya", label: `Tugas saya (${slots.filter((s) => s.mine).length})` } : undefined}>
        {p.schedule.kind !== "ok" ? (
          <NotOk w={p.schedule} />
        ) : p.schedule.data.length === 0 ? (
          <CardNote>Belum ada jadwal ruang hari ini.</CardNote>
        ) : (
          <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,18em),1fr))] gap-x-8 gap-y-6 [&>section]:max-w-[52em]">
            {p.schedule.data.map((g) => (
              <section key={g.key} aria-label={g.roomName} className="grid min-w-0 content-start gap-3">
                <h3 className="m-0 border-b border-border pb-2 text-sm font-medium text-foreground [overflow-wrap:anywhere]">{g.roomName} <span className="tabular font-normal text-muted-foreground">({g.slots.length})</span></h3>
                <CardRows label={g.roomName} rows={g.slots.map((s) => ({
                  key: s.id, href: s.href, person: true, title: s.patientName, subtitle: `${s.mine ? "Tugas Anda · " : ""}${facts(s)}`, badge: s.status && <StatusBadge tone={s.status.tone}>{s.status.label}</StatusBadge>,
                }))} />
              </section>
            ))}
          </div>
        )}
      </SectionCard>
    </DashboardPage>
  );
}
