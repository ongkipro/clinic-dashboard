// Tes spot in the room and on the examination sheet (CF-10): the newest one of the same service in one line at the start, one quiet line when a laser or IPL waits on skin
// type IV to VI without one, and the list with its two forms. It never holds a start.
import "server-only";
import { Button } from "../../../components/ui/button";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import type { RenderedContext } from "../../../modules/org/context/context";
import { spotFor, type TestSpot, type TestSpots, testSpots } from "../../../modules/treatment/test-spots";
import { unitText } from "../../../modules/treatment/device-fields";
import { activeZone } from "../active-zone";
import { clockAt } from "../branch-time";
import { AREA_LABEL } from "../pemeriksaan/_media/labels";
import { CLINICAL_CARD, Section } from "../pemeriksaan/section";
import { ROOM_BUTTONS } from "./labels";
import { own } from "./own";
import { day, moment } from "./record-text";
import { SpotForm, SpotResultForm } from "./test-spot-form";

type From = "room" | "exam" | "call";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
export const loadSpots = (visit: string) => own("test-spots", (db) => testSpots(db, visit));
const RESULT: Record<NonNullable<TestSpot["result"]>, { label: string; tone: StatusTone }> = { safe: { label: "Aman", tone: "success" }, other_settings: { label: "Ulang dengan setelan lain", tone: "warning" }, postponed: { label: "Tunda", tone: "danger" } };
const resultOf = (s: TestSpot, today: string) => (s.result ? RESULT[s.result] : { label: s.look_on > today ? `Dilihat ${day(s.look_on)}` : "Menunggu dilihat", tone: "neutral" as StatusTone });
const local = (iso: string, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** "Tes spot 18 Des 2026, aman, Diode 1, lengan, 1,2 J/cm²": a test on another machine or place is seen as such (ENG-05). */
export function SpotLine({ spots, item }: { spots: TestSpots | null; item: string }) {
  const x = spotFor(spots, item);
  if (!x || !spots) return null;
  if ("quiet" in x) return <p className={muted}>{`Belum ada tes spot untuk layanan ini. Jenis kulit pasien Fitzpatrick ${x.quiet}.`}</p>;
  const { spot: s } = x;
  const r = resultOf(s, spots.today);
  return <p className={`m-0 text-sm [overflow-wrap:anywhere] ${s.result && s.result !== "safe" ? "font-semibold text-warning" : ""}`}>{[`Tes spot ${day(local(s.done_at, s.timezone))}`, r.label.toLowerCase(), s.device, s.area, unitText(s.settings), s.note].filter(Boolean).join(", ")}</p>;
}

const photosOf = (t: TestSpots, tz: string) => t.photos.map((p) => ({ id: p.id, label: `${AREA_LABEL[p.area as keyof typeof AREA_LABEL] ?? "Foto"}, ${clockAt(p.taken_at, tz)}` }));
export async function SpotList({ ctx, spots: t, from }: { ctx: RenderedContext; spots: TestSpots; from: From }) {
  const photos = photosOf(t, await activeZone());
  return (
    <ul aria-label="Tes spot pasien" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
      {t.spots.map((s) => {
        const r = resultOf(s, t.today);
        return (
          <li key={s.id} className="grid min-w-0 gap-1 py-3 first:pt-0 last:pb-0">
            <div className="flex min-w-0 flex-wrap items-center gap-2"><span className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{`${s.service}, ${s.area}`}</span><StatusBadge tone={r.tone}>{r.label}</StatusBadge></div>
            <p className={muted}>{`${s.device}: ${unitText(s.settings)}. Dikerjakan ${s.by} ${moment(s.done_at, s.timezone)}, ${s.branch}.`}</p>
            {s.result && <p className={muted}>{`${s.note ? `${s.note}. ` : ""}Dilihat ${s.looked_by} ${moment(s.looked_at!, s.timezone)}.`}</p>}
            {(s.photo || s.result_photo) && <div className="flex min-w-0 flex-wrap gap-2">{([["Foto saat tes", s.photo], ["Foto hasil", s.result_photo]] as const).map(([label, id]) => id && <Button key={label} asChild variant="outline" size="sm"><a href={`/pasien/foto/${id}`} target="_blank" rel="noopener" className="no-underline">{label}</a></Button>)}</div>}
            {t.may && <div className="justify-self-start pt-1"><SpotResultForm page={from} ctx={ctx} spot={s.id} name={`${s.service}, ${s.area}`} seen={s.result} photos={photos} /></div>}
          </li>
        );
      })}
    </ul>
  );
}
/** The section of the room; `bare`: inside a section that already has its card and heading. */
export async function TestSpotSection({ ctx, visit, spots: t, bare = false, from = "room" }: { ctx: RenderedContext; visit: string; spots: TestSpots | null; bare?: boolean; from?: From }) {
  if (!t) return bare ? <p className={muted}>Tes spot belum dapat ditampilkan. Muat ulang halaman.</p> : null;
  const makes = t.open && t.may && t.services.length > 0 && t.devices.length > 0;
  if (t.spots.length === 0 && !makes) return bare ? <p className={muted}>{t.services.length === 0 ? "Klinik ini belum punya layanan laser atau IPL." : "Belum ada alat laser atau IPL yang aktif di cabang ini."}</p> : null;
  const photos = photosOf(t, await activeZone());
  const inner = (
    <>
      {t.spots.length === 0 ? <p className={muted}>Belum ada tes spot.</p> : <SpotList ctx={ctx} spots={t} from={from} />}
      {makes && <div className="justify-self-start"><SpotForm page={from} ctx={ctx} visit={visit} services={t.services} devices={t.devices} photos={photos} from={plus(t.today, 1)} to={plus(t.today, 90)} /></div>}
    </>
  );
  if (bare) return <div className="grid min-w-0 gap-3">{inner}</div>;
  return <section aria-label="Tes Spot" className={`${CLINICAL_CARD} ${ROOM_BUTTONS}`}><h2 className="m-0 text-base font-semibold">Tes Spot</h2>{inner}</section>;
}
/** On the examination sheet: its own section, left out by a clinic without a laser or IPL. */
export async function ExamSpots({ ctx, visit }: { ctx: RenderedContext; visit: string }) {
  const t = await loadSpots(visit);
  if (t && t.spots.length === 0 && t.services.length === 0) return null;
  return <Section id="tes-spot-h" title="Tes Spot" description="Dicoba di area kecil sebelum laser atau IPL."><TestSpotSection ctx={ctx} visit={visit} spots={t} from="exam" bare /></Section>;
}
/** On the call of that day (Telepon Pasien): what was tried on the visit, and where its result is written. */
export async function CallSpots({ ctx, visit }: { ctx: RenderedContext; visit: string }) {
  const t = await loadSpots(visit);
  const here = t && { ...t, spots: t.spots.filter((s) => s.visit_id === visit) };
  return here && here.spots.length > 0 ? <SpotList ctx={ctx} spots={here} from="call" /> : <p className={muted}>Hasilnya dicatat dokter atau perawat.</p>;
}
