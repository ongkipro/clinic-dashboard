// Janji Terdampak (FF-2), pure: the groups of the worklist, the times offered to a patient whose place cannot be filled, and the messages to copy. No
// database, no Next.js (tests/ui/terdampak.test.ts). The messages say neither why somebody is absent nor what the patient comes for: they may
// reach another person's phone.
import type { AffectedRow, Outage, OutageKind } from "../../../../modules/scheduling/outages/outages";
import type { Openings } from "../../../../modules/scheduling/booking/booking";
import { dayLabel, dayTitle, localDate, time, ZONE } from "../labels";
import { minuteOf } from "../board";

export type Work = { swap: AffectedRow[]; offer: AffectedRow[]; tell: AffectedRow[]; done: AffectedRow[]; plan: AffectedRow[] };
/** swap: a colleague or another place is free at that hour. offer: nobody is, so the patient gets other times. */
export function groups(rows: readonly AffectedRow[], kind: OutageKind): Work {
  const out: Work = { swap: [], offer: [], tell: [], done: [], plan: [] };
  for (const r of rows) {
    if (r.phase === "open" || r.phase === "here") out[(kind === "staff" ? r.options.length > 0 : r.place !== null) ? "swap" : "offer"].push(r);
    else out[r.phase].push(r);
  }
  return out;
}

export type Offer = { startsAt: Date; staffId: string; name: string };
type Span = { from: number; until: number };
/** Up to three times per row: the nearest hour of its own day, then of the days after it. A person, a room and a device are offered once at a time, so two
 *  patients never read the same place. */
export function offers(rows: readonly AffectedRow[], by: Record<string, Openings>, tz: string, now: Date): Record<string, Offer[]> {
  const taken = new Map<string, Span[]>();
  const free = (id: string, s: Span) => !(taken.get(id) ?? []).some((x) => x.from < s.until && s.from < x.until);
  const out: Record<string, Offer[]> = {};
  for (const r of rows) {
    const open = r.versionId ? by[r.versionId] : undefined;
    const day = localDate(r.startsAt, tz);
    const hour = minuteOf(r.startsAt, day, tz);
    const days = new Map<string, Openings["starts"]>();
    for (const s of open?.starts ?? []) {
      const d = localDate(s.startsAt, tz);
      if (d >= day && s.startsAt > now) days.set(d, [...(days.get(d) ?? []), s]);
    }
    const mine: Offer[] = [];
    const near = [...days.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([d, xs]) => xs.map((s) => ({ s, off: Math.abs(minuteOf(s.startsAt, d, tz) - hour) })).sort((a, b) => a.off - b.off || a.s.startsAt.getTime() - b.s.startsAt.getTime()));
    // one time per day first; when there are fewer than three days, the next best hours of the same days, an hour or more apart
    for (let round = 0; round < 2 && mine.length < 3; round++) {
      for (const xs of near) {
        for (const { s } of xs) {
          if (mine.length >= 3) break;
          const span = { from: s.startsAt.getTime(), until: s.endsAt.getTime() };
          if (mine.some((m) => Math.abs(m.startsAt.getTime() - span.from) < 3_600_000)) continue;
          const who = s.staff.find((id) => free(id, span));
          const places = [...Object.values(s.rooms), ...Object.values(s.devices)].map((ids) => ids.find((id) => free(id, span)));
          if (!who || places.includes(undefined)) continue;
          for (const id of [who, ...(places as string[])]) taken.set(id, [...(taken.get(id) ?? []), span]);
          mine.push({ startsAt: s.startsAt, staffId: who, name: open!.staff[who] ?? "Petugas" });
          if (round === 0) break;
        }
      }
    }
    out[r.id] = mine.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  }
  return out;
}

/** "Sabtu, 26 Des 2026 jam 10.30 WIB" */
export const longAt = (d: Date, tz: string) => `${dayTitle(localDate(d, tz))} jam ${time(d, tz)} ${ZONE[tz] ?? ""}`.trim();
/** "Sab, 26 Des 10.30" on a button. */
export const shortAt = (d: Date, tz: string) => `${dayLabel(localDate(d, tz))} ${time(d, tz)}`;
export const replacedText = (branch: string, startsAt: Date, tz: string, name: string) =>
  `Halo, kami dari ${branch}. Petugas untuk janji Anda pada ${longAt(startsAt, tz)} berhalangan. ${name} siap menggantikan pada jam yang sama. Mohon balas pesan ini bila Anda setuju, atau bila ingin jam lain. Terima kasih.`;
export const offersText = (branch: string, startsAt: Date, tz: string, list: readonly Offer[]) =>
  `Halo, kami dari ${branch}. Mohon maaf, janji Anda pada ${longAt(startsAt, tz)} tidak bisa kami layani pada jam itu. ${list.length > 0
    ? `Kami bisa pada:\n${list.map((o, i) => `${i + 1}. ${longAt(o.startsAt, tz)}`).join("\n")}\nMohon balas dengan pilihan Anda, atau tulis hari lain yang Anda inginkan.`
    : "Mohon balas dengan hari dan jam yang Anda inginkan."} Terima kasih.`;
export const movedText = (branch: string, startsAt: Date, tz: string, name: string) =>
  `Halo, kami dari ${branch}. Janji Anda sudah dipindah ke ${longAt(startsAt, tz)} dengan ${name}. Sampai bertemu.`;

/** "Hari ini 11.02 sampai selesai", "Sab, 26 Des 09.00 sampai 12.00", "sampai dikabari lagi". */
export function outageTime(o: Pick<Outage, "from" | "until" | "kind">, today: string, tz: string, now: Date): string {
  const d = localDate(o.from, tz);
  const start = o.from <= now ? "Sejak" : "Mulai";
  const from = `${start} ${d === today ? "" : `${dayLabel(d)} `}${time(o.from, tz)}`;
  if (!o.until) return `${from} sampai dikabari lagi`;
  const last = new Date(o.until.getTime() - 1);
  const e = localDate(last, tz);
  const midnight = localDate(o.until, tz) !== e;
  if (midnight) return `${from} sampai akhir hari${e === d ? "" : ` ${dayLabel(e)}`}`;
  return `${from} sampai ${e === d ? "" : `${dayLabel(e)} `}${time(o.until, tz)}`;
}
export const KIND_WORD: Record<OutageKind, string> = { staff: "Petugas", room: "Ruang", device: "Alat" };
/** Longer than a day: a leave, recorded by whoever keeps the roster. */
export const LONGER = [{ value: "sick", label: "Sakit" }, { value: "absent", label: "Izin" }] as const;
export const KEEPERS: readonly string[] = ["owner", "admin_pusat", "manager"];
