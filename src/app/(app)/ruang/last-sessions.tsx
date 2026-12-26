// Instruksi Dokter and Sesi Lalu beside each treatment (CF-1): what the doctor signed for today, and the last three sessions of the same service or kind at every
// branch, for whoever has the open visit. Read only: a dose or a setting of last time is shown as what was written down, never as a proposal.
import "server-only";
import { Disclosure } from "../../../components/ui/disclosure";
import { listMedia } from "../../../modules/clinical/media/media";
import { type LastSession, lastSessions, type LastSessions, type SkinType } from "../../../modules/treatment/record";
import { ANGLE_LABEL, defaultPair, isPhoto, MOMENT_LABEL, type Photo, SIDE_LABEL } from "../pemeriksaan/_media/labels";
import { Img } from "../pemeriksaan/_media/photos";
import { doseText } from "../pemeriksaan/point-map";
import { own } from "./own";
import { moment } from "./record-text";
import { RecordView } from "./record-view";

const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const dayOf = (iso: string, tz: string) => moment(iso, tz).split(", ")[0].replace(/ \d{2}\.\d{2}.*$/, "");
export const loadLast = (visit: string) => own("last-sessions", (db) => lastSessions(db, visit));
/** The marked photos of the patient (CF-5), for the sessions above; the database gives only what the reader may open. */
export const loadSessionPhotos = async (last: LastSessions | null | undefined, patient: string): Promise<Photo[]> =>
  !last || (last.recent.length === 0 && last.items.every((i) => i.sessions.length === 0)) ? [] : ((await own("session-photos", (db) => listMedia(db, patient))) ?? []).filter(isPhoto).filter((p) => p.moment);
export const skinText = (s: SkinType) => `Fitzpatrick ${s.value}, dicatat ${s.doctor} ${dayOf(s.signed_at, s.timezone)}`;

/** `last` null: could not be read, and the card says so. */
export function DoctorOrder({ last, item, name }: { last: LastSessions | null; item: string; name: string }) {
  if (!last) return <p className={muted}>Instruksi dokter dan sesi lalu belum dapat ditampilkan. Muat ulang halaman.</p>;
  const orders = last.items.find((x) => x.plan_item_id === item)?.orders ?? [];
  const dosed = orders.find((o) => o.dose_micro);
  const note = orders.find((o) => o.note);
  const rows: [string, string][] = [
    ...(dosed ? [["Dosis", doseText(dosed.dose_micro!, dosed.dose_unit!)] as [string, string]] : []),
    ...(note ? [["Catatan tindakan ini", note.note!] as [string, string]] : []),
    ...orders.filter((o) => o.plan_note).map((o) => [orders.length > 1 && !o.visit_here ? "Catatan rencana sebelumnya" : "Catatan rencana", o.plan_note!] as [string, string]),
    ...(last.skin ? [["Jenis kulit", skinText(last.skin)] as [string, string]] : []),
  ];
  return (
    <section aria-label={`Instruksi dokter ${name}`} className="grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-muted/35 px-4 py-3">
      <h3 className="m-0 text-sm font-semibold">Instruksi dokter</h3>
      {rows.length > 0 && (
        <dl className="m-0 grid min-w-0 gap-2 text-sm">
          {rows.map(([k, v], i) => <div key={i} className="min-w-0"><dt className="text-muted-foreground">{k}</dt><dd className="m-0 whitespace-pre-wrap font-medium [overflow-wrap:anywhere]">{v}</dd></div>)}
        </dl>
      )}
      {orders.length === 0 ? <p className={muted}>Dokter belum menandatangani pemeriksaannya.</p>
        : !dosed && !note && !orders.some((o) => o.plan_note) && <p className={muted}>Dokter tidak menulis dosis atau catatan khusus.</p>}
      {orders.length > 0 && <p className={muted}>{`Ditandatangani ${orders[0].doctor}. Tanyakan dokter bila berbeda dengan yang Anda dengar.`}</p>}
    </section>
  );
}

function Pair({ s, photos }: { s: LastSession; photos: Photo[] }) {
  const own = photos.filter((p) => p.visit_id === s.visit_id && p.plan_item_id === s.plan_item_id);
  const shown = defaultPair(own) ?? own.slice(0, 1);
  if (shown.length === 0) return null;
  return (
    <div className="mt-3 grid min-w-0 max-w-[28rem] grid-cols-2 gap-2">
      {shown.map((p) => (
        <figure key={p.id} className="m-0 grid min-w-0 content-start gap-1">
          <Img id={p.id} width={p.thumb_width ?? p.width} height={p.thumb_height ?? p.height} thumb={!!p.thumb_width} label={`${MOMENT_LABEL[p.moment!]} ${s.name}, ${ANGLE_LABEL[p.angle]}`} href={{ url: `/pasien/foto/${p.id}`, label: "Buka foto ukuran penuh" }} />
          <figcaption className="text-xs text-muted-foreground">{`${MOMENT_LABEL[p.moment!]}, ${ANGLE_LABEL[p.angle].toLowerCase()}${p.side ? ` ${SIDE_LABEL[p.side].toLowerCase()}` : ""}`}</figcaption>
        </figure>
      ))}
    </div>
  );
}
function Session({ s, open, photos }: { s: LastSession; open: boolean; photos: Photo[] }) {
  return (
    <Disclosure open={open} summary={<>{s.name}<span className="font-normal text-muted-foreground">{` ${dayOf(s.finished_at, s.timezone)}, ${s.branch}`}</span></>}>
      <div className="min-w-0 pb-3 pt-1"><RecordView r={s} /><Pair s={s} photos={photos} /></div>
    </Disclosure>
  );
}
export function LastTreatments({ last, item, name, photos = [] }: { last: LastSessions | null; item: string; name: string; photos?: Photo[] }) {
  const past = last?.items.find((x) => x.plan_item_id === item)?.sessions;
  if (!past) return null;
  return (
    <section aria-label={`Sesi lalu ${name}`} className="grid min-w-0 gap-1 [--target:var(--target-clinical)]">
      <h3 className="m-0 text-sm font-semibold">Sesi lalu</h3>
      {past.length === 0 ? <p className={muted}>Belum pernah mendapat tindakan ini atau yang sejenis di klinik ini.</p>
        : <p className={muted}>{`Catatan ${past.length === 1 ? "sesi terakhir" : `${past.length} sesi terakhir`} di semua cabang, bukan anjuran untuk hari ini.`}</p>}
      {past.map((s, i) => <Session key={s.execution_id} s={s} open={i === 0} photos={photos} />)}
    </section>
  );
}

/** On the examination sheet, also before a plan exists: the last treatments of any kind. */
export function RecentTreatments({ last, photos = [] }: { last: LastSessions | null; photos?: Photo[] }) {
  if (!last || last.recent.length === 0) return null;
  return (
    <div className="grid min-w-0 gap-1">
      <p className={muted}>Tindakan terakhir pasien di semua cabang, bukan anjuran untuk hari ini.</p>
      {last.recent.map((s) => <Session key={s.execution_id} s={s} open={false} photos={photos} />)}
    </div>
  );
}
