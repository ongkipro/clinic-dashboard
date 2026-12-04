// Jadwal segments, shared presentation (HYG-NAV-2): the segment bar (Kalender · Daftar · Online · Tunggu), branch chips and an appointment
// row. Server components; names and MRNs only, never clinical content. Compact widths stack the row; regular widths keep it on one card.
import { cn } from "cn";
import Link from "next/link";
import { buttonVariants } from "../../../../components/ui/button";
import { LinkTabs } from "../../../../components/ui/link-tabs";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { CalendarRow } from "../../../../modules/scheduling/appointments/appointments";
import { CHANNEL, dayLabel, localDate, STATE, time, ZONE } from "../labels";
import { manageHref } from "./model";

export const muted = "m-0 text-xs text-muted-foreground";
export const chip = "inline-flex h-8 max-md:min-h-[40px] items-center rounded-md px-3 text-sm text-foreground no-underline";

export function Main({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">{children}</main>;
}

export function Chips({ label, items }: { label: string; items: { label: string; href: string; active?: boolean }[] }) {
  return <LinkTabs label={label} items={items} ariaCurrent="page" />;
}

export type Segment = "kalender" | "daftar" | "online" | "tunggu";
export function Segments({ active, cabang, waitlist }: { active: Segment; cabang: string; waitlist: boolean }) {
  const q = `?cabang=${cabang}`;
  const items = [
    { id: "kalender", label: "Kalender", href: `/jadwal${q}` },
    { id: "daftar", label: "Daftar", href: `/jadwal/daftar${q}` },
    { id: "online", label: "Online", href: `/jadwal/online${q}` },
    ...(waitlist ? [{ id: "tunggu", label: "Tunggu", href: `/jadwal/tunggu${q}` }] : []),
  ];
  return <LinkTabs as="nav" label="Bagian jadwal" ariaCurrent="page" items={items.map((i) => ({ label: i.label, href: i.href, active: i.id === active }))} />;
}

export function AppointmentRow({ a, tz, branchId, write, pay = false }: { a: CalendarRow; tz: string; branchId: string; write: boolean; pay?: boolean }) {
  const st = STATE[a.state] ?? { label: a.state, tone: "neutral" as const };
  const day = localDate(a.startsAt, tz);
  return (
    <li data-appointment={a.id} className="grid min-w-0 gap-1.5 rounded-[var(--radius-group)] border border-border bg-card p-3.5 shadow-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="text-sm font-semibold tabular-nums text-foreground">{dayLabel(day)} · {time(a.startsAt, tz)}–{time(a.endsAt, tz)} {ZONE[tz] ?? ""}</span>
        <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
      </div>
      <span className="min-w-0 text-sm [overflow-wrap:anywhere]"><strong>{a.patientName}</strong> <span className={muted}>· {a.patientMrn}</span></span>
      <span className={`${muted} [overflow-wrap:anywhere]`}>{`${a.serviceName} · ${a.performerName} · via ${CHANNEL[a.channel] ?? (a.channel === "online" ? "booking online" : a.channel)}`}</span>
      {/* Ubah Jadwal and Batalkan live on the Kalender day view (RowActions): the same booking has one place to change it. A held booking
          (Menunggu DP) has no Kalender action: deposit_receive moves it to Terjadwal, so the Kasir payers get Terima DP (HYG-AUDIT-48). */}
      {write && a.state === "held" && (pay
        ? <Link href={`/kasir/paket-saldo/${a.patientId}#dp`} className="inline-flex min-h-[var(--target)] items-center justify-self-start font-semibold text-[var(--tint)]">Terima DP di Kasir</Link>
        : <span className={muted}>Menunggu DP: diterima di Kasir.</span>)}
      {write && ["booked", "confirmed"].includes(a.state) && (
        <Link href={manageHref(branchId, day)} className="inline-flex min-h-[var(--target)] items-center justify-self-start font-semibold text-[var(--tint)]">Ubah atau batalkan di Kalender</Link>
      )}
    </li>
  );
}

export function Empty({ message, action }: { message: string; action?: { label: string; href: string } }) {
  return (
    <div role="status" className="grid gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      <p className="m-0 text-sm text-muted-foreground">{message}</p>
      {action && <Link href={action.href} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-self-start no-underline")}>{action.label}</Link>}
    </div>
  );
}
