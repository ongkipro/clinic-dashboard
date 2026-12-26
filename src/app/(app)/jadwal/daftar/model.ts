// Jadwal segments, pure (HYG-NAV-2; 19 §2.3): status filters of Daftar Reservasi, the Booking Online Masuk queue and the Daftar Tunggu
// grouping. No database, no Next.js: tests/ui/hyg-nav-2.test.ts runs these. The rows link to the appointment's page (/jadwal/[id]), which
// holds the changes.
import type { AppointmentState, CalendarRow } from "../../../../modules/scheduling/appointments/appointments";
import type { WaitlistRow } from "../../../../modules/scheduling/waitlist/waitlist";

// 19 §2.3 "Status: dibuat, dikonfirmasi, datang, … tidak datang, batal, dijadwal ulang" over the stored states (0062). "Menunggu DP" (held)
// counts as dibuat. In-treatment and finished are visit states (Hari Ini), not appointment states.
export const STATUS_FILTERS = [
  { id: "semua", label: "Semua", states: null },
  // labels are the badge words of the states (jadwal/labels.ts STATE), so a chip and the cards it filters read the same
  { id: "dibuat", label: "Terjadwal", states: ["held", "booked"] },
  { id: "dikonfirmasi", label: "Dikonfirmasi", states: ["confirmed"] },
  { id: "datang", label: "Datang", states: ["arrived"] },
  { id: "tidak-datang", label: "Tidak Datang", states: ["no_show"] },
  { id: "batal", label: "Dibatalkan", states: ["cancelled"] },
  { id: "dijadwal-ulang", label: "Dipindah", states: ["rescheduled"] },
] as const satisfies readonly { id: string; label: string; states: readonly AppointmentState[] | null }[];
export type StatusId = (typeof STATUS_FILTERS)[number]["id"];
export const parseStatus = (v: unknown): StatusId => (STATUS_FILTERS.find((f) => f.id === v)?.id ?? "semua");

const byStart = (a: CalendarRow, b: CalendarRow) => a.startsAt.getTime() - b.startsAt.getTime() || (a.id < b.id ? -1 : 1);

export function filterReservations(rows: readonly CalendarRow[], status: StatusId): CalendarRow[] {
  const f = STATUS_FILTERS.find((x) => x.id === status)!;
  return rows.filter((r) => f.states === null || (f.states as readonly string[]).includes(r.state)).sort(byStart);
}
export const countByStatus = (rows: readonly CalendarRow[]) =>
  Object.fromEntries(STATUS_FILTERS.map((f) => [f.id, filterReservations(rows, f.id).length])) as Record<StatusId, number>;

// Besok: who still has to be called about their appointment of that day, then those who said yes; each by time. What was cancelled, moved or already came is left out.
export const callQueue = (rows: readonly CalendarRow[]) => [
  ...rows.filter((r) => r.state === "held" || r.state === "booked").sort(byStart), ...rows.filter((r) => r.state === "confirmed").sort(byStart),
];
// The message to copy: clinic, day and time; never the treatment and no name, for it may reach another person's phone.
export const callMessage = (branch: string, day: string, clock: string) =>
  `Halo, kami dari ${branch}. Kami ingin memastikan janji Anda pada ${day} jam ${clock}. Mohon balas pesan ini bila Anda jadi datang, atau bila perlu pindah jadwal. Terima kasih.`;

// Booking Online Masuk: online bookings not yet confirmed (held: waiting for the DP; booked: waiting for confirmation), soonest first.
export const ONLINE_WAITING: readonly AppointmentState[] = ["held", "booked"];
export const onlineQueue = (rows: readonly CalendarRow[]) => rows.filter((r) => r.channel === "online" && ONLINE_WAITING.includes(r.state)).sort(byStart);

// Daftar Tunggu: what the patient asked for (FF-7). Monday first, as every calendar of the app; the number is the weekday of the database.
export const DAYS = [["Sen", 1], ["Sel", 2], ["Rab", 3], ["Kam", 4], ["Jum", 5], ["Sab", 6], ["Min", 0]].map(([short, id]) => ({ id: id as number, short: short as string }));
export const PARTS = [{ id: "pagi", label: "Pagi (sampai 12.00)" }, { id: "siang", label: "Siang (12.00 sampai 15.00)" }, { id: "sore", label: "Sore dan malam" }];
export function wishText(r: Pick<WaitlistRow, "wish_days" | "wish_parts" | "wish_staff">): string {
  const days = r.wish_days ? DAYS.filter((d) => r.wish_days!.includes(d.id)).map((d) => d.short).join(", ") : "";
  const parts = r.wish_parts ? PARTS.filter((x) => r.wish_parts!.includes(x.id)).map((x) => (x.id === "sore" ? "sore dan malam" : x.id)).join(" dan ") : "";
  const all = [days, parts, r.wish_staff ? `dengan ${r.wish_staff}` : ""].filter(Boolean).join(", ");
  return all && `Ingin: ${all}`;
}
// To copy: clinic, day and time; no treatment and no name, as callMessage.
export const slotMessage = (branch: string, at: string) =>
  `Halo, kami dari ${branch}. Ada jadwal kosong pada ${at}. Bila Anda mau, mohon balas pesan ini secepatnya, karena jadwal ini juga ditunggu pasien lain. Terima kasih.`;

// Daftar Tunggu: entries per service, offered first then waiting, oldest first within each (the order the desk calls them).
export type WaitGroup = { itemId: string; rows: WaitlistRow[] };
export function waitlistGroups(rows: readonly WaitlistRow[]): WaitGroup[] {
  const m = new Map<string, WaitlistRow[]>();
  for (const r of rows) m.set(r.item_id, [...(m.get(r.item_id) ?? []), r]);
  const rank = (r: WaitlistRow) => (r.state === "offered" ? 0 : 1);
  return [...m.entries()]
    .map(([itemId, xs]) => ({ itemId, rows: xs.sort((a, b) => rank(a) - rank(b) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)) }))
    .sort((a, b) => a.rows[0].created_at.localeCompare(b.rows[0].created_at) || a.itemId.localeCompare(b.itemId));
}

// One state at a time (10 State Copy Patterns): nothing at all → empty; something, but not for this filter → filtered-empty.
export type ListState = "empty" | "filtered-empty" | "rows";
export const listState = (total: number, shown: number): ListState => (total === 0 ? "empty" : shown === 0 ? "filtered-empty" : "rows");
