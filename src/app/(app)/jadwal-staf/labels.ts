// Jadwal Staf labels (T-043). A plain module: server pages import values from here, never from the client
// forms module (the T-036 lesson: a value imported from "use client" is a client reference).
export const DAY_SHORT = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
export const ROLE_LABEL: Record<string, string> = { doctor: "Dokter", nurse: "Perawat", therapist: "Terapis", pharmacist: "Apoteker", bc: "BC", fo_cashier: "FO/Kasir" };
/** A person with two roles counts once, under the first in this order. */
export const firstRole = (roles: readonly string[]) => Object.keys(ROLE_LABEL).find((r) => roles.includes(r));
/** The rows of the week: doctors first, then the order of ROLE_LABEL; a person with two roles stands under the first. A heading only where there is more than one role. */
export function rosterRows<S extends { roles: readonly string[] }>(staff: readonly S[]): ({ head: string } | { staff: S })[] {
  const groups = Object.keys(ROLE_LABEL).map((r) => ({ head: ROLE_LABEL[r], staff: staff.filter((s) => firstRole(s.roles) === r) })).filter((g) => g.staff.length > 0);
  return groups.flatMap((g) => [...(groups.length > 1 ? [{ head: g.head }] : []), ...g.staff.map((s) => ({ staff: s }))]);
}
export const LEAVE_LABEL: Record<string, string> = { leave: "Cuti", sick: "Sakit", absent: "Izin" };
/** The kinds that can be recorded over booked appointments (0472): nobody can move them before falling ill. Cuti is planned, so its appointments go first. */
export const SUDDEN: readonly string[] = ["sick", "absent"];
export const dayLabel = (d: string) => new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
/** "1.041": a count as it is written here. */
export const nf = (n: number) => new Intl.NumberFormat("id-ID").format(n);
/** "4 Jan – 10 Jan": a week by its Monday. */
export const weekLabel = (monday: string) => {
  const at = (n: number) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(Date.parse(`${monday}T00:00:00Z`) + n * 86_400_000));
  return `${at(0)} – ${at(6)}`;
};
