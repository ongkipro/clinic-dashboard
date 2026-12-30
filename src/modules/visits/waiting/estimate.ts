// "Masih lama?" (FF-5, PR-71, UX-6): for whom a patient waits, since when, why she stands where she stands, and about how long it still takes. Always a range, and
// "belum bisa diperkirakan" when a duration or the person is not known. Pure: visit_waits gives the facts. No service name and no health word comes out of here.
type Step = "not_started" | "in_progress" | "done" | "not_needed" | "blocked";
export type WaitVisit = {
  id: string; patientId: string; checkedInAt: Date; startsAt: Date | null; since: Date; mine: boolean; assigned: string | null; doctorId?: string | null; // whose patient she is (0673)
  intake: Step; doctor: Step; selection: Step; consent: Step; payment: Step; preparation: Step; treatment: Step; dispensing: Step;
  for: { staffId: string; minutes: number | null }[]; with: { staffId: string; from: Date }[];
};
export type Person = { id: string; name: string; doctor: boolean; late: number };
export type Waits = { now: Date; timezone: string; people: Person[]; visits: WaitVisit[]; coming: { id: string; staffId: string; startsAt: Date; minutes: number | null }[] };
export type Wait = {
  waiting: boolean; what: string; minutes: number; // since the last thing that was done with her
  order: string | null; // why she stands there
  range: { from: number; to: number } | null; // minutes from now; null with `estimated`: nobody can say
  estimated: boolean; ahead: number; mine: boolean;
};
export const LONG = 30, TOO_LONG = 60; // minutes: when a wait turns yellow, then red
const MIN = 60_000, FAR = 240;
const clock = (d: Date, tz: string) => new Intl.DateTimeFormat("id-ID", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
const open = (s: Step) => s === "in_progress" || s === "blocked";

// Whom she waits for: her own doctor while the doctor is next (0673), else who is set for her, else who was booked, else the only doctor of today when the doctor is next.
function personOf(v: WaitVisit, w: Waits): Person | null {
  if (v.with.length > 0 || v.treatment === "done" || open(v.payment) || open(v.dispensing) || v.intake === "in_progress") return null;
  const by = (id: string | null | undefined) => w.people.find((p) => p.id === id) ?? null;
  const own = v.doctor === "not_started" ? by(v.doctorId) : null;
  if (own) return own;
  const booked = by(v.assigned) ?? by(v.for[0]?.staffId);
  if (booked && !(booked.doctor && v.doctor === "done" && v.treatment !== "not_started" && v.preparation !== "in_progress")) return booked;
  const doctors = w.people.filter((p) => p.doctor);
  return v.doctor === "not_started" && v.for.length === 0 && doctors.length === 1 ? doctors[0] : null;
}
const place = (v: WaitVisit) => (v.startsAt ?? v.checkedInAt).getTime(); // a booking stands at its hour, who came without one at her arrival
const minutesFor = (v: WaitVisit, id: string) => { const m = v.for.filter((f) => f.staffId === id); return m.length === 0 || m.some((f) => !f.minutes) ? null : m.reduce((n, f) => n + f.minutes!, 0); };

export function waitsOf(w: Waits): Record<string, Wait> {
  const now = w.now.getTime();
  const people = new Map(w.visits.map((v) => [v.id, personOf(v, w)]));
  const out: Record<string, Wait> = {};
  for (const v of w.visits) {
    const p = people.get(v.id) ?? null, named = (id: string) => w.people.find((x) => x.id === id)?.name ?? "petugas";
    const minutes = Math.max(0, Math.floor((now - v.since.getTime()) / MIN));
    const order = v.startsAt ? `janji ${clock(v.startsAt, w.timezone)}` : `tanpa janji, datang ${clock(v.checkedInAt, w.timezone)}`;
    const base = { minutes, order, range: null, estimated: false, ahead: 0, mine: v.mine };
    if (v.with.length > 0) { out[v.id] = { ...base, waiting: false, order: null, what: `Bersama ${named(v.with[0].staffId)} sejak ${clock(v.with[0].from, w.timezone)}` }; continue; }
    if (v.intake === "in_progress") { out[v.id] = { ...base, waiting: false, order: null, what: "Sedang didampingi" }; continue; }
    if (open(v.payment)) { out[v.id] = { ...base, waiting: true, order: null, what: "Menunggu pembayaran" }; continue; }
    if (open(v.dispensing)) { out[v.id] = { ...base, waiting: true, order: null, what: "Menunggu produk diserahkan" }; continue; }
    if (v.treatment === "done") { out[v.id] = { ...base, waiting: false, order: null, what: "Selesai dilayani" }; continue; }
    if (!p && v.doctor === "done") { out[v.id] = { ...base, waiting: true, order: null, what: v.selection === "not_started" ? "Menunggu pilihan pasien" : "Menunggu tindakan" }; continue; }
    const what = p ? `Menunggu ${p.name}` : v.doctor === "not_started" && v.intake === "done" ? "Menunggu dokter" : "Menunggu pendampingan";
    if (!p) { out[v.id] = { ...base, waiting: true, what, estimated: true }; continue; }
    const first = w.visits.filter((x) => x.id !== v.id && people.get(x.id)?.id === p.id && (place(x) < place(v) || (place(x) === place(v) && x.id < v.id)));
    const busy = w.visits.flatMap((x) => x.with.filter((y) => y.staffId === p.id).map((y) => ({ from: y.from.getTime(), minutes: minutesFor(x, p.id) })));
    const later = w.coming.filter((c) => c.staffId === p.id && c.startsAt.getTime() <= place(v)); // booked before her and not here yet: perhaps
    const known = [...first.map((x) => minutesFor(x, p.id)), ...busy.map((x) => x.minutes), ...later.map((c) => c.minutes)];
    if (known.some((m) => m === null)) { out[v.id] = { ...base, waiting: true, what, estimated: true, ahead: first.length }; continue; }
    // the hour of the first booking of this person plus the delay, while she or he has not begun
    const planned = [...first, v].flatMap((x) => (x.startsAt ? [x.startsAt.getTime()] : []));
    const begins = p.late > 0 && busy.length === 0 ? Math.max(now, (planned.length > 0 ? Math.min(...planned) : now) + p.late * MIN) : now;
    const rest = busy.map((x) => x.from + x.minutes! * MIN - now).map((ms) => Math.max(ms, 5 * MIN)); // over time already: five minutes more
    const own = v.startsAt ? v.startsAt.getTime() + p.late * MIN : 0; // nobody is called before the hour she booked
    const ahead = first.reduce((n, x) => n + minutesFor(x, p.id)! * MIN, 0);
    const from = Math.max(begins + Math.max(0, ...rest) * 0.8 + ahead * 0.8, own);
    const to = Math.max(begins + Math.max(0, ...rest) * 1.2 + ahead * 1.2 + later.reduce((n, c) => n + c.minutes! * MIN, 0), own) + 10 * MIN;
    const range = { from: Math.max(0, Math.floor((from - now) / MIN / 5) * 5), to: Math.ceil((to - now) / MIN / 5) * 5 };
    out[v.id] = { ...base, waiting: true, what, estimated: true, ahead: first.length, range: range.to > FAR ? null : range };
  }
  return out;
}
export const tone = (w: Pick<Wait, "waiting" | "minutes">) => (!w.waiting || w.minutes < LONG ? "neutral" : w.minutes < TOO_LONG ? "warning" : "danger");
export const waited = (m: number) => (m < 60 ? `${m} menit` : `${Math.floor(m / 60)} jam${m % 60 ? ` ${m % 60} menit` : ""}`);
export function estimateText(w: Wait): string | null {
  if (!w.waiting || !w.estimated) return null;
  if (!w.range) return "belum bisa diperkirakan";
  return w.range.from === 0 ? `Perkiraan paling lama ${waited(w.range.to)} lagi` : `Perkiraan ${waited(w.range.from).replace(/ menit$/, w.range.to < 60 ? "" : " menit")} sampai ${waited(w.range.to)} lagi`;
}
export const orderText = (w: Wait) => (w.waiting && w.order ? [w.order, w.ahead > 0 && `${w.ahead} pasien lebih dulu`].filter(Boolean).join(", ") : null);
// To somebody who still comes. No service and no reason.
export const lateText = (clinic: string, p: Pick<Person, "name" | "late">) =>
  `Halo, kami dari ${clinic}. Hari ini jadwal ${p.name} mundur sekitar ${waited(p.late)}. Anda bisa datang ${waited(p.late)} lebih lambat dari jam janji. Bila ingin mengganti waktu, balas pesan ini. Terima kasih.`;
