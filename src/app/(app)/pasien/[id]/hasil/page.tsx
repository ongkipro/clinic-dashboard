// Gambar Hasil (/pasien/[id]/hasil, CF-11): two photos of one patient as one picture with the clinic's name and the days. To look at together it needs nothing; to keep it
// for other patients or for publishing it needs the patient's own consent, for this picture, its places and its last day. Below it: what was agreed before and where it hangs.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { SectionCard } from "../../../../../components/dashboard/section-card";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { Button } from "../../../../../components/ui/button";
import { Field } from "../../../../../components/ui/field";
import { FormSelect } from "../../../../../components/ui/form-select";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { UUID } from "../../../../../lib/form";
import { listMedia } from "../../../../../modules/clinical/media/media";
import { shortDay } from "../../../../../modules/clinical/plans/words";
import { RESULT_READERS, resultPage } from "../../../../../modules/clinical/results/results";
import { BARRIER, CLOSED, type OwnPicture, PLACES, type ResultPage } from "../../../../../modules/clinical/results/words";
import { type RenderedContext, renderedContext } from "../../../../../modules/org/context/context";
import { requestContext } from "../../../../../modules/org/context/store";
import { currentText } from "../../../../../modules/patients/consents/consents";
import { activeZone } from "../../../active-zone";
import { clockAt } from "../../../branch-time";
import { defaultPair, isPhoto, markText, type Photo, viewsOf } from "../../../pemeriksaan/_media/labels";
import { ownRead } from "../../../pemeriksaan/own-read";
import { DownForm, StopForm } from "../../hasil/forms";
import { ResultImage } from "../../hasil/image";
import { GrantConsent } from "../consent-form";
import { ResultMaker } from "./maker";

export const metadata: Metadata = { title: "Gambar Hasil", robots: { index: false, follow: false } };
type Q = { sebelum?: string | string[]; sesudah?: string | string[] };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Q> };
const note = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
const later = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The two photos asked for, the earlier one first; else the pair Bandingkan would take. */
function pairOf(photos: Photo[], q: Q): [Photo, Photo] | null {
  const by = (x: Q["sebelum"]) => photos.find((p) => p.id === x);
  const [a, b] = [by(q.sebelum), by(q.sesudah)];
  if (!a || !b || a.id === b.id) return defaultPair(photos);
  return a.taken_at <= b.taken_at ? [a, b] : [b, a];
}

async function Choose({ photos, pair, days }: { photos: Photo[]; pair: [Photo, Photo] | null; days: Record<string, string> }) {
  const tz = await activeZone();
  // Before and after are often of one day: what it was taken for, and the clock where the day alone does not tell them apart.
  const name = (p: Photo, all: Photo[]) => {
    const day = shortDay(days[p.id] ?? p.taken_at.slice(0, 10)), mark = markText(p);
    return `${day}${all.some((o) => o.id !== p.id && shortDay(days[o.id] ?? o.taken_at.slice(0, 10)) === day) ? `, ${clockAt(p.taken_at, tz)}` : ""}${mark ? ` (${mark})` : ""}`;
  };
  const options = viewsOf(photos).map((v) => <optgroup key={v.id} label={cap(v.label)}>{v.photos.map((p) => <option key={p.id} value={p.id}>{`${cap(v.label)}, ${name(p, v.photos)}`}</option>)}</optgroup>);
  return (
    <form method="get" aria-label="Pilih dua foto" className="grid min-w-0 gap-3 @min-[36em]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] @min-[36em]:items-end">
      <Field label="Sebelum">{(c) => <FormSelect {...c} name="sebelum" required defaultValue={pair?.[0].id ?? ""}><option value="" disabled>Pilih foto</option>{options}</FormSelect>}</Field>
      <Field label="Sesudah">{(c) => <FormSelect {...c} name="sesudah" required defaultValue={pair?.[1].id ?? ""}><option value="" disabled>Pilih foto</option>{options}</FormSelect>}</Field>
      <Button type="submit" variant="outline" className="justify-self-start">Tampilkan</Button>
    </form>
  );
}

function Agreed({ ctx, list }: { ctx: RenderedContext; list: OwnPicture[] }) {
  return (
    <SectionCard id="disimpan" title="Gambar yang diizinkan pasien" description="Yang masih berlaku tampil di Hasil Perawatan tanpa nama pasien.">
      <ul aria-label="Gambar yang diizinkan pasien" className="m-0 grid min-w-0 list-none grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] items-start gap-4 p-0">
        {list.map((r) => {
          const name = `${r.treatment}, ${shortDay(r.before_on)} dan ${shortDay(r.after_on)}`;
          return (
            <li key={r.id} className="grid min-w-0 content-start gap-2 text-sm">
              {!r.closed && <ResultImage id={r.id} width={r.width} height={r.height} label={`Sebelum dan sesudah ${name}`} />}
              <p className="m-0 font-medium [overflow-wrap:anywhere]">{name}</p>
              <span className="justify-self-start"><StatusBadge tone={r.closed ? "neutral" : "success"}>{r.closed ? CLOSED[r.closed] : `Berlaku sampai ${shortDay(r.ends_on)}`}</StatusBadge></span>
              <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{`${r.places.length ? `Di klinik, ${r.places.map((p) => PLACES[p].toLowerCase()).join(", ")}` : "Hanya di klinik"}. Mata ${r.eyes_covered ? "ditutup" : "terlihat"}. Dicatat ${r.made_by}, ${shortDay(r.made_on)}.`}</p>
              {r.uses.length > 0 && (
                <ul aria-label={`Tempat memasang ${name}`} className="m-0 grid min-w-0 list-none gap-2 p-0">
                  {r.uses.map((u) => (
                    <li key={u.id} className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
                      <span>{`${PLACES[u.place]}: ${u.note}`}</span>
                      <span className="text-xs text-muted-foreground">{u.down_on ? `Diturunkan ${shortDay(u.down_on)}, ${u.down_by}` : `Diunduh ${shortDay(u.on)}, ${u.by}`}</span>
                      {r.closed && !u.down_on && <><span className="text-warning">Turunkan gambar dari tempat ini.</span><DownForm ctx={ctx} use={u.id} name={`${PLACES[u.place]}, ${u.note}`} from="patient" /></>}
                    </li>
                  ))}
                </ul>
              )}
              {!r.closed && <StopForm ctx={ctx} id={r.id} name={name} />}
            </li>
          );
        })}
      </ul>
    </SectionCard>
  );
}

async function Make({ ctx, id, d, photos, pair }: { ctx: RenderedContext; id: string; d: ResultPage; photos: Photo[]; pair: [Photo, Photo] | null }) {
  if (photos.length < 2) return (
    <div className="grid min-w-0 justify-items-start gap-3">
      <p className={note}>Belum ada dua foto yang dapat Anda buka. Foto sebelum dan sesudah diambil saat pasien berkunjung, dan terkumpul di Profil Pasien, bagian Foto & Dokumen.</p>
      <Button asChild variant="outline"><Link href={`/pasien/${id}?bagian=foto`} prefetch={false} className="no-underline">Buka Foto & Dokumen</Link></Button>
    </div>
  );
  const ready = pair && !d.barrier;
  const text = ready && !d.consent ? await ownRead("publication-text", (db) => currentText(db, "publication")) : null;
  return (
    <div className="@container grid min-w-0 gap-4">
      <Choose photos={photos} pair={pair} days={d.days} />
      {!pair && <p className={note}>Belum ada dua foto dengan sudut dan area yang sama. Pilih dua foto di atas.</p>}
      {pair && (
        <ResultMaker key={`${pair[0].id}${pair[1].id}`} ctx={ctx} patient={id} clinic={d.clinic}
          sides={[pair[0], pair[1]].map((p) => ({ id: p.id, width: p.width, height: p.height, on: d.days[p.id] ?? p.taken_at.slice(0, 10) })) as never}
          save={ready && d.consent && d.treatments.length > 0 ? { treatments: d.treatments, from: later(d.today, 1), to: later(d.today, 5 * 365) } : null} />
      )}
      {pair && d.barrier && <p role="note" className={note}>{BARRIER[d.barrier] ?? CLOSED[d.barrier]}</p>}
      {ready && d.treatments.length === 0 && <p role="note" className={note}>Gambar dapat disimpan setelah satu tindakan pasien selesai.</p>}
      {ready && !d.consent && (
        <div className="grid min-w-0 gap-3 border-t border-border pt-4">
          <p className="m-0 text-sm font-medium">Pasien belum mengizinkan publikasi foto.</p>
          <p className={note}>{text ? "Gambar di atas boleh dilihat pasien sekarang dan tidak disimpan. Untuk ditunjukkan ke pasien lain, tunjukkan teks ini dan catat izinnya."
            : "Gambar di atas boleh dilihat pasien sekarang dan tidak disimpan. Teks izin publikasi belum diterbitkan. Owner menerbitkannya di Privasi & Persetujuan."}</p>
          {text && <div className="max-w-[72ch]"><GrantConsent ctx={ctx} patient={id} texts={{ publication: { id: text.id, version: text.version, body: text.body } }} active={[]} only="publication" path={`/pasien/${id}/hasil`} /></div>}
        </div>
      )}
      {ready && d.consent && d.pictures.length === 0 && <p className={note}>Gambar disimpan hanya setelah pasien menyetujui gambar ini.</p>}
    </div>
  );
}

async function Body({ params, searchParams }: Props) {
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !RESULT_READERS.includes(c.actingRole)) return <PermissionState title="Gambar Hasil" object="gambar hasil perawatan" roles={[...RESULT_READERS] as Role[]} role={c?.actingRole} />;
  if (!UUID.test(id)) notFound();
  const media = await ownRead("result-photos", (db) => listMedia(db, id));
  const photos = (media ?? []).filter(isPhoto);
  const pair = pairOf(photos, q);
  const d = await ownRead("result-page", (db) => resultPage(db, id, pair?.[0].id, pair?.[1].id));
  if (!d) notFound();
  const ctx = renderedContext(c);
  if (media && photos.length < 2 && d.pictures.length === 0) return (
    <ListPage as="section" title="Gambar Hasil" subtitle={`${d.patient.name}, ${d.patient.mrn}`} back={{ label: "Profil Pasien", href: `/pasien/${id}` }} secondary={[{ label: "Hasil Perawatan", href: "/pasien/hasil" }]}
      state={{ kind: "empty", message: "Belum ada dua foto yang bisa dibandingkan. Foto sebelum dan sesudah diambil saat pasien berkunjung.", action: "Buka Foto & Dokumen", actionHref: `/pasien/${id}?bagian=foto` }} />
  );
  return (
    <ListPage as="section" title="Gambar Hasil" subtitle={`${d.patient.name}, ${d.patient.mrn}`} back={{ label: "Profil Pasien", href: `/pasien/${id}` }} secondary={[{ label: "Hasil Perawatan", href: "/pasien/hasil" }]} state={{ kind: "rows" }}>
      <div className="grid min-w-0 gap-4">
        <SectionCard id="gambar" title="Sebelum dan sesudah" description="Pilih dua foto dari sudut yang sama.">
          {media ? <Make ctx={ctx} id={id} d={d} photos={photos} pair={pair} /> : <p className={note}>Foto belum dapat ditampilkan. Muat ulang halaman.</p>}
        </SectionCard>
        {d.pictures.length > 0 && <Agreed ctx={ctx} list={d.pictures} />}
      </div>
    </ListPage>
  );
}

export default function GambarHasilPage(p: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Gambar Hasil" back={{ label: "Daftar Pasien", href: "/pasien" }} /><LoadingList rows={4} /></>}><Body {...p} /></Suspense>
    </main>
  );
}
