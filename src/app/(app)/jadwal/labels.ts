// Jadwal labels (T-045). A plain module: server pages import values from here, never from the client
// forms module (T-036 lesson).
import type { StatusTone } from "../../../components/ui/status-badge";

export const STATE: Record<string, { label: string; tone: StatusTone }> = {
  held: { label: "Menunggu DP", tone: "warning" },
  booked: { label: "Terjadwal", tone: "neutral" },
  confirmed: { label: "Dikonfirmasi", tone: "success" },
  arrived: { label: "Datang", tone: "success" },
  no_show: { label: "Tidak Datang", tone: "danger" },
  // locked (purple lock) is the signed-record / closed-period token: a cancelled or moved booking is neither
  cancelled: { label: "Dibatalkan", tone: "danger" },
  rescheduled: { label: "Dipindah", tone: "neutral" },
};
// Still to come although its time is over (or the later time a late patient gave): the list says so instead of the state it had before.
export const overdue = (a: { state: string; startsAt: Date; expectedAt?: Date | null }, now: number) => (a.state === "booked" || a.state === "confirmed") && Math.max(a.startsAt.getTime(), a.expectedAt?.getTime() ?? 0) < now;
export const ZONE: Record<string, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };
export const CHANNEL: Record<string, string> = { walk_in: "Datang langsung", phone: "Telepon", whatsapp: "WhatsApp", staff: "Staf" };
export const time = (d: Date, tz: string) => new Intl.DateTimeFormat("id-ID", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
export const dayLabel = (d: string) => new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
// A day heading or a date in running text: "Selasa, 1 Des 2026" / "1 Des 2026" (the house format; ISO never shown).
export const dayTitle = (d: string) => new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
export const dateText = (d: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
// "Sen, 4 Jan 2027": the date a search or an answer names.
export const dateLabel = (d: string) => new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
export const localDate = (d: Date, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d);

// Tandai Tidak Datang's question (HYG-AUDIT-48): no-show forfeits a held DP whatever the SET-10 cutoff (deposit_on_patient_change
// p_no_show), so the question names the amount when the reader sees it, the rule when DP booking is on, else that it is final.
export const rupiah = (n: number) => `${n < 0 ? "-" : ""}Rp${new Intl.NumberFormat("id-ID").format(Math.abs(n))}`;
// `result` (deposit_no_show_results, 0325): what will happen to this booking's DP; without it the general rule is said.
export const noShowQuestion = (label: string, held: { amount: number; opening?: boolean } | null, dpBooking: boolean, result?: string) =>
  `Tandai ${label} tidak datang? ${result && result !== "forfeited" ? `${held ? `DP ${rupiah(held.amount)}` : "DP"} ${result === "moved_to_balance" ? "masuk saldo pasien, tidak hangus."
    : result === "waiting" ? "tidak hangus, karena petugas, ruang, atau alatnya tidak tersedia. Pasien memilih saldo atau uang kembali." : "belum bisa diputuskan di sini, karena pasien dilayani pada hari yang sama. Buka janjinya."}` : held?.opening ? `DP ${rupiah(held.amount)} dari data awal klinik masuk saldo pasien, tidak hangus.` : held ? `DP ${rupiah(held.amount)} hangus, menjadi hak klinik.`
    : result === "forfeited" ? "DP yang ditahan hangus, menjadi hak klinik." : dpBooking ? "DP yang ditahan (bila ada) hangus, menjadi hak klinik." : "Status ini tidak bisa dibatalkan."}`;
// Several services in one visit, friends who come together (0520): said beside the service on every list.
export const togetherText = (links?: { kind: "visit" | "friends"; n: number }[]) =>
  (links ?? []).map((x) => (x.kind === "visit" ? `${x.n} layanan sekali datang` : `datang bersama, ${x.n} orang`)).join(", ") || null;

/** The box that holds the hours to choose from. A long list scrolls in it: its last line fades out, so one sees that it goes on (as PANE_ROWS in templates.tsx). */
export const HOURS_BOX = "mt-1.5 grid max-h-[22rem] min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,8rem),1fr))] gap-2 overflow-y-auto p-0.5 pb-6 [scrollbar-width:thin] [mask-image:linear-gradient(to_bottom,#000_calc(100%-1.5rem),transparent)]";
/** A box to choose from a row of choices (hour, person, day), with its radio or checkbox inside. */
export const CHOICE = "flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-2 rounded-[var(--radius-field)] border border-[var(--separator)] px-3 py-1.5 has-[:checked]:border-primary has-[:checked]:bg-tint-select";
