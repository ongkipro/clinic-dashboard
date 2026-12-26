"use client";
// Foto & Bandingkan (HYG-AUDIT-43, PR-32, CLIN-015, 19:86–88): the photo grid by angle, Ambil Foto, Bandingkan and Hapus Foto, shared by
// the doctor's sheet, Pendampingan and the patient profile. Images load through /pasien/foto/<id> (a fresh audited token per load; no
// token in HTML), with their stored width/height so nothing shifts; grid images are lazy thumbnails, the compare pair is eager and full.
import { useActionState, useEffect, useId, useState, useTransition } from "react";
import { ContextFields } from "../../../../components/context-fields";
import Link from "next/link";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { FileInput } from "../../../../components/ui/file-input";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_HINT, FIELD_INPUT_CLINICAL, FIELD_LABEL } from "../../../../components/ui/form-styles";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { Comparison, MediaRow, PhotoAngle, PhotoArea, PhotoSide, PhotoTreatment } from "../../../../modules/clinical/media/media";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../kasir/confirm";
import { GrantConsent } from "../../pasien/[id]/consent-form";
import { compareAction, type CompareState, type MediaState, removeAction, uploadAction } from "./actions";
import { extension, type Prepared, preparePhoto } from "./encode";
import { dayAt, momentAt } from "../../branch-time";
import { PhotoSlider } from "./slider";
import { AreaField, AreaForm } from "./area";
import { DocumentForm, MarkFields, MarkForm } from "./mark";
import { ANGLE_LABEL, type AreaChoice, areaReady, defaultPair, noArea, groupByAngle, type Marked, markText, missingPhotos, nextAngle, type Photo, photoBefore, proposedMark, REASON_LABEL, SHOWN, SIDE_LABEL, sided } from "./labels";
import { FormNotice } from "../../../../components/ui/form-notice";
import { Key } from "../../../../components/ui/form-key";

const muted = "m-0 text-sm text-muted-foreground";
const zone = (p: MediaRow) => (p as PanelPhoto).tz ?? "Asia/Jakarta";
const day = (p: MediaRow) => dayAt(p.taken_at, zone(p));
// Before and after of one treatment are often of the same day: the time tells them apart.
const moment = (p: MediaRow) => momentAt(p.taken_at, zone(p));
const src = (id: string, thumb = false) => `/pasien/foto/${id}${thumb ? "?ukuran=kecil" : ""}`;
const alt = (p: Photo) => `Foto ${ANGLE_LABEL[p.angle]}${p.side ? ` ${SIDE_LABEL[p.side].toLowerCase()}` : ""} ${day(p)}`;

export type PanelPhoto = Photo & { removable: boolean; markable: boolean; thisVisit: boolean; nameable: boolean; tz?: string };
/** `areas`: what the acting role may photograph; `treatments`: what a photo of this visit can belong to; `documents`: may add a PDF. */
type UploadTo = { visit: string; patient: string; areas: PhotoArea[]; treatments: PhotoTreatment[]; documents: boolean };
export type PanelProps = {
  ctx: RenderedContext; path: string; photos: PanelPhoto[]; documents: MediaRow[];
  upload: UploadTo | null; consent: boolean | null; compare: boolean; folded?: boolean;
  /** The photo consent text in force for a role that may record the patient's answer here; null: not published; absent: another role records it. */
  consentText?: { id: string; version: number; body: string } | null;
  initial: Comparison | null;
  /** The treatments of the visit the panel stands on, for a photo that is marked later and the line about a missing one. */
  treatments: PhotoTreatment[];
  /** Whose photos: the way to Gambar Hasil (CF-11), for who may make one. */
  patient?: string;
};

// One image with its stored size (aspect-ratio from width/height: no layout shift); a failed load says so and offers a retry. `href`
// wraps only the loaded image in a link: the failed state's "Coba lagi" is never inside it (no nested interactive elements).
export function Img({ id, width, height, label, thumb, eager = false, fill = false, href }: {
  id: string; width: number; height: number; label: string; thumb: boolean; eager?: boolean; fill?: boolean; href?: { url: string; label: string };
}) {
  const [tries, setTries] = useState(0);
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div className="grid min-w-0 place-items-center gap-2 rounded-lg border border-border bg-muted/40 p-3 text-center" style={{ aspectRatio: `${width} / ${height}` }}>
        {/* The browser does not tell why; the 61st photo in a minute is refused (RATE-4), so the wait is said here. */}
        <p className={muted}>Foto tidak dapat dimuat. Bila baru membuka banyak foto, tunggu 1 menit.</p>
        <Button type="button" variant="outline" className="min-h-[44px]" onClick={() => { setFailed(false); setTries((n) => n + 1); }}>Coba lagi</Button>
      </div>
    );
  }
  const url = `${src(id, thumb)}${tries ? `${thumb ? "&" : "?"}ulang=${tries}` : ""}`;
  const img = (
    // eslint-disable-next-line @next/next/no-img-element -- private, per-load audited bytes: never through the image optimizer or a cache
    <img key={url} src={url} width={width} height={height} alt={label} loading={eager ? "eager" : "lazy"} decoding="async"
      onError={() => setFailed(true)} className={fill ? "block size-full object-contain" : "block h-auto w-full rounded-lg bg-muted object-contain"}
      style={fill ? undefined : { aspectRatio: `${width} / ${height}` }} />
  );
  return href ? <a href={href.url} target="_blank" rel="noopener" aria-label={href.label} className="block min-w-0 rounded-lg">{img}</a> : img;
}

// ── Ambil Foto ──────────────────────────────────────────────────────────────────────────────────
// The file is prepared once on choice (EXIF orientation applied, ≤ 2048 px, WebP or JPEG, a 480 px thumbnail; no EXIF leaves the
// browser) and kept until a known answer remounts the form (n): a retry after an unknown outcome sends the same bytes under the same key.
// The action is called directly (not through useActionState), so a failed request (network drop, 413) is an unknown outcome too: n
// stays, the form keeps its key and bytes instead of being torn down by the error boundary.
const NETWORK = "Koneksi terputus sebelum jawaban diterima; foto mungkin sudah tersimpan. Tekan Simpan Foto lagi untuk memastikan; foto tidak akan tercatat dua kali.";
function Upload({ ctx, path, upload, photos }: { ctx: RenderedContext; path: string; upload: UploadTo; photos: PanelPhoto[] }) {
  const [area, setArea] = useState<AreaChoice>(() => noArea(upload.areas));
  const [angle, setAngle] = useState<PhotoAngle>("depan");
  const [side, setSide] = useState<PhotoSide | "">("");
  // Proposed from where the treatments stand now; a choice of the person holds until the next proposal differs.
  const proposal = proposedMark(upload.treatments);
  const [choice, setChoice] = useState<{ of: string; mark: Marked | null } | null>(null);
  const of = `${proposal?.item}${proposal?.moment}`;
  const mark = choice?.of === of ? choice.mark : proposal;
  const [s, setS] = useState<MediaState>({});
  const [pending, start] = useTransition();
  const act = (f: FormData) => start(async () => {
    try {
      const next = await uploadAction(s, f);
      setS(next);
    } catch {
      setS((p) => ({ error: NETWORK, n: p.n }));
    }
  });
  // After a stored photo the next angle of the protocol is preselected (state adjusted while rendering the new answer).
  const [seen, setSeen] = useState(s.n ?? 0);
  if ((s.n ?? 0) !== seen) {
    setSeen(s.n ?? 0);
    if (s.ok) {
      // left first, then the same view of the right side, then the next angle
      if (sided(angle) && side === "left") setSide("right");
      else { setAngle((a) => nextAngle(a)); setSide(""); }
      setArea((a) => (a.area === "intimate" ? { ...a, agreed: false, noFace: false, companion: "" } : a)); // each intimate photo is agreed on its own
    }
  }
  return <UploadForm key={`u${s.n ?? 0}`} ctx={ctx} path={path} upload={upload} photos={photos} angle={angle} setAngle={setAngle} area={area} setArea={setArea} side={side} setSide={setSide} mark={mark} setMark={(m) => setChoice({ of, mark: m })} act={act} pending={pending} s={s} />;
}
function UploadForm({ ctx, path, upload, photos, angle, setAngle, area, setArea, side, setSide, mark, setMark, act, pending, s }: {
  side: PhotoSide | ""; setSide: (s: PhotoSide | "") => void; mark: Marked | null; setMark: (m: Marked | null) => void;
  ctx: RenderedContext; path: string; upload: UploadTo; photos: PanelPhoto[]; angle: PhotoAngle; setAngle: (a: PhotoAngle) => void; area: AreaChoice; setArea: (a: AreaChoice) => void;
  act: (f: FormData) => void; pending: boolean; s: MediaState;
}) {
  const id = useId();
  const [k] = useState(() => crypto.randomUUID());
  const [prep, setPrep] = useState<{ p: Prepared; url: string; angle: PhotoAngle } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Still mounted after a submit and not pending: the outcome was unknown (a known answer remounts the form), or the photo was refused before
  // the database (s.open: everything can be changed). After an unknown outcome the key, bytes and angle are locked, so "Simpan Foto" again replays the same request instead of adding the photo twice.
  const [sent, setSent] = useState(false);
  const locked = sent && !pending && !s.open;
  const shot = prep?.angle ?? angle;
  const seen = sided(shot) ? side : "";
  const ready = areaReady(area) && (!sided(shot) || side !== "");
  const before = photoBefore(photos, shot, area.area, seen || undefined);
  useEffect(() => () => { if (prep) URL.revokeObjectURL(prep.url); }, [prep]);
  async function choose(file: File | undefined) {
    setErr(null);
    setPrep(null);
    if (!file) return;
    if (!["image/jpeg", "image/png"].includes(file.type)) { setErr("Pilih foto JPEG atau PNG."); return; }
    setBusy(true);
    try {
      const p = await preparePhoto(file);
      setPrep({ p, url: URL.createObjectURL(p.thumb), angle });
    } catch {
      setErr("Foto ini tidak utuh atau tidak bisa dibaca. Ambil ulang fotonya.");
    } finally {
      setBusy(false);
    }
  }
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!prep || pending || !ready) return;
    const f = new FormData();
    for (const n of ["ctx_t", "ctx_r", "ctx_b"]) f.set(n, (e.currentTarget.elements.namedItem(n) as HTMLInputElement).value);
    f.set("key", k);
    f.set("path", path);
    f.set("visit", upload.visit);
    f.set("patient", upload.patient);
    // The angle the bytes were prepared for: a retry after an unknown outcome posts the same body.
    f.set("angle", prep.angle);
    f.set("area", area.area);
    if (area.area === "intimate") { f.set("agreed", area.agreed ? "1" : ""); f.set("no_face", area.noFace ? "1" : ""); f.set("companion", area.companion); }
    if (mark) { f.set("treatment", mark.item); f.set("moment", mark.moment); }
    if (seen) f.set("side", seen);
    f.set("full", prep.p.full, `foto.${extension(prep.p.full)}`);
    f.set("thumb", prep.p.thumb, `kecil.${extension(prep.p.thumb)}`);
    setSent(true);
    act(f);
  }
  const preview = prep && (
    // eslint-disable-next-line @next/next/no-img-element -- a local preview (blob:) of the prepared thumbnail
    <img src={prep.url} alt={`Pratinjau foto ${ANGLE_LABEL[prep.angle]}`} className="block h-auto w-full rounded-lg bg-muted" />
  );
  return (
    <form method="post" onSubmit={submit} aria-label="Ambil foto klinis" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} />
      <div className="grid min-w-0 gap-1">
        <span id={`${id}-a`} className={FIELD_LABEL}>Sudut foto</span>
        {/* Each angle is a 52 px clinical target even when the six wrap onto several rows at 390 px (the clinical track sets only its own
            min-height, so wrapped rows shrank to 28 px). */}
        <FormSegmented clinical className="grid grid-cols-3 [&>button]:min-h-[var(--target-clinical)] @min-[48em]:grid-cols-6" value={prep?.angle ?? angle} aria-labelledby={`${id}-a`} disabled={locked}
          onValueChange={(v) => { if (v) { setAngle(v as PhotoAngle); if (prep) setPrep({ ...prep, angle: v as PhotoAngle }); } }}
          options={(Object.keys(ANGLE_LABEL) as PhotoAngle[]).map((a) => ({ value: a, label: ANGLE_LABEL[a] }))} />
      </div>
      {sided(shot) && (
        <div className="grid min-w-0 gap-1">
          <span id={`${id}-s`} className={FIELD_LABEL}>Sisi pasien</span>
          <FormSegmented clinical className="justify-self-start" value={side} aria-labelledby={`${id}-s`} disabled={locked || pending} onValueChange={(v) => { if (v) setSide(v as PhotoSide); }}
            options={(Object.keys(SIDE_LABEL) as PhotoSide[]).map((x) => ({ value: x, label: SIDE_LABEL[x] }))} />
          {side === "" && <p className={FIELD_HINT}>Pilih kiri atau kanan. Keduanya tidak dibandingkan satu sama lain.</p>}
        </div>
      )}
      {upload.treatments.length > 0 && <MarkFields treatments={upload.treatments} value={mark} onChange={setMark} disabled={locked || pending} />}
      <AreaField areas={upload.areas} value={area} onChange={setArea} disabled={locked || pending} />
      <div className={before ? "grid min-w-0 items-start gap-4 @min-[36em]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" : "grid min-w-0"}>
      <div className="grid min-w-0 content-start gap-1">
        <label htmlFor={`${id}-f`} className={FIELD_LABEL}>Ambil Foto</label>
        <FileInput id={`${id}-f`} accept="image/jpeg,image/png" capture="environment" aria-describedby={`${id}-h`} disabled={locked}
          onChange={(e) => void choose(e.currentTarget.files?.[0])} className="min-h-[var(--target-clinical)]" />
        <p id={`${id}-h`} className={FIELD_HINT}>Di ponsel atau tablet, kamera belakang terbuka. Lokasi dan data perangkat di dalam foto dihapus sebelum dikirim.</p>
        {area.area !== "" && !before && <p className={muted}>{`Belum ada foto ${ANGLE_LABEL[prep?.angle ?? angle].toLowerCase()} sebelum tindakan untuk area ini.`}</p>}
      </div>
      {before && (
        <figure className={`m-0 grid min-w-0 content-start gap-1 ${prep ? "" : "max-w-[16rem]"}`}>
          <div className={prep ? "grid min-w-0 grid-cols-2 items-start gap-2" : "min-w-0"}>
            <Img key={before.id} id={before.id} width={before.thumb_width ?? before.width} height={before.thumb_height ?? before.height} label={`Foto lalu, ${alt(before)}`} thumb={!!before.thumb_width && !!before.thumb_height} />
            {prep && preview}
          </div>
          <figcaption className={muted}>{`Foto lalu ${day(before)}${before.thisVisit ? ", kunjungan ini" : ""}${prep ? " di kiri, foto baru di kanan" : ""}. Samakan jarak dan cahaya, tanpa riasan.`}</figcaption>
        </figure>
      )}
      </div>
      {busy && <p role="status" className={muted}>Menyiapkan foto…</p>}
      {err && <p role="alert" className="m-0 text-[var(--danger)]">{err}</p>}
      {prep && (
        <div className="grid min-w-0 max-w-[16rem] gap-1">
          {!before && preview}
          <span className={muted}>{`${ANGLE_LABEL[prep.angle]} · ${prep.p.width} × ${prep.p.height} px`}</span>
        </div>
      )}
      <Button type="submit" variant="outline" aria-disabled={!prep || pending || busy || !ready} aria-busy={pending || undefined} className="min-h-[var(--target-clinical)] max-md:min-h-[var(--target-clinical)] justify-self-start max-md:w-full">
        {pending ? "Mengunggah…" : "Simpan Foto"}
      </Button>
      <FormNotice answer={s} />
    </form>
  );
}

// ── Hapus Foto: a reason and a two-step confirm; the database keeps the history ─────────────────────
function Remove({ ctx, path, photo }: { ctx: RenderedContext; path: string; photo: Photo }) {
  const [s, act, pending] = useActionState<MediaState, FormData>(removeAction, {});
  const id = useId();
  return (
    <Disclosure summary="Hapus" tone="danger">
      <form action={act} key={`r${s.n ?? 0}`} aria-label={`Hapus ${alt(photo)}`} className="grid min-w-0 gap-2 pt-1">
        <ContextFields ctx={ctx} />
        <Key />
        <input type="hidden" name="path" value={path} />
        <input type="hidden" name="media" value={photo.id} />
        <label htmlFor={`${id}-r`} className={FIELD_LABEL}>Alasan menghapus</label>
        <input id={`${id}-r`} name="reason" required minLength={3} maxLength={500} defaultValue={s.values?.reason} placeholder="Misalnya: salah pasien, foto buram" className={FIELD_INPUT_CLINICAL} />
        <ConfirmSubmit label="Hapus Foto" pending={pending} ask={`Hapus ${alt(photo)} dari tampilan? Riwayatnya tetap tersimpan.`} />
        <FormNotice answer={s} />
      </form>
    </Disclosure>
  );
}

// ── Bandingkan (CLIN-015): two photos side by side at equal size, warnings in plain words, never a score ──
function Compare({ ctx, photos, initial, patient }: { ctx: RenderedContext; photos: Photo[]; initial: Comparison | null; patient?: string }) {
  const pair = defaultPair(photos);
  const [s, act] = useActionState<CompareState, FormData>(compareAction, initial ? { result: initial } : {});
  const id = useId();
  const byId = new Map(photos.map((p) => [p.id, p]));
  const r = s.result;
  const shown = r ? [byId.get(r.earlier.id), byId.get(r.later.id)].filter((p): p is Photo => !!p) : [];
  const [view, setView] = useState("sisi");
  const canSlide = shown.length === 2 && shown[0].angle === shown[1].angle && (!shown[0].side || !shown[1].side || shown[0].side === shown[1].side);
  const caption = (p: Photo, i: number) => `${i === 0 ? "Sebelum" : "Sesudah"} · ${ANGLE_LABEL[p.angle]}${p.side ? ` ${SIDE_LABEL[p.side].toLowerCase()}` : ""} · ${moment(p)}`;
  const option = (p: Photo) => <option key={p.id} value={p.id}>{`${ANGLE_LABEL[p.angle]}${markText(p) ? ` (${markText(p)})` : ""} · ${moment(p)}`}</option>;
  const pick = <option value="" disabled>Pilih foto</option>;
  return (
    <section aria-labelledby={`${id}-h`} className="grid min-w-0 gap-3">
      <h3 id={`${id}-h`} className="m-0 text-sm font-semibold text-foreground">Bandingkan</h3>
      {!pair && <p className={muted}>Belum ada dua foto dengan sudut dan area yang sama. Foto dari sudut berbeda tidak menunjukkan perubahan.</p>}
      <form action={act} aria-label="Pilih foto untuk dibandingkan" className="grid min-w-0 gap-3 @min-[36em]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] @min-[36em]:items-end">
        <ContextFields ctx={ctx} />
        <div className="grid min-w-0 gap-1">
          <label htmlFor={`${id}-a`} className={FIELD_LABEL}>Sebelum</label>
          <FormSelect clinical id={`${id}-a`} name="a" required defaultValue={s.values?.a ?? pair?.[0].id ?? ""}>{pick}{photos.map(option)}</FormSelect>
        </div>
        <div className="grid min-w-0 gap-1">
          <label htmlFor={`${id}-b`} className={FIELD_LABEL}>Sesudah</label>
          <FormSelect clinical id={`${id}-b`} name="b" required defaultValue={s.values?.b ?? pair?.[1].id ?? ""}>{pick}{photos.map(option)}</FormSelect>
        </div>
        <SubmitButton variant="outline" pendingLabel="Membandingkan…" className="min-h-[var(--target-clinical)] max-md:min-h-[var(--target-clinical)] justify-self-start max-md:w-full">Bandingkan</SubmitButton>
      </form>
      {s.error && <p role="alert" className="m-0 text-[var(--danger)]">{s.error}</p>}
      {r && shown.length === 2 && (
        <div className="grid min-w-0 gap-3">
          {r.reasons.length > 0 ? (
            <ul aria-label="Peringatan perbandingan" className="m-0 flex min-w-0 list-none flex-wrap gap-2 p-0">
              {r.reasons.map((x) => <li key={x}><StatusBadge tone="warning">{REASON_LABEL[x]}</StatusBadge></li>)}
            </ul>
          ) : <p className={muted}>Sudut, rasio dan jarak waktu sesuai untuk dibandingkan.</p>}
          {canSlide && (
            <FormSegmented value={view} onValueChange={setView} aria-label="Cara membandingkan" className="justify-self-start"
              options={[{ value: "sisi", label: "Berdampingan" }, { value: "geser", label: "Geser" }]} />
          )}
          {canSlide && view === "geser" ? (
            <div className="min-w-0 max-w-[48rem]">
              <PhotoSlider key={`${shown[0].id}${shown[1].id}`} width={shown[0].width!} height={shown[0].height!} labels={[caption(shown[0], 0), caption(shown[1], 1)]}
                before={<Img id={shown[0].id} width={shown[0].width!} height={shown[0].height!} label={alt(shown[0])} thumb={false} eager fill />}
                after={<Img id={shown[1].id} width={shown[1].width!} height={shown[1].height!} label={alt(shown[1])} thumb={false} eager fill />} />
            </div>
          ) : <div className="grid min-w-0 grid-cols-2 gap-2">
            {shown.map((p, i) => (
              <figure key={p.id} className="m-0 grid min-w-0 content-start gap-1">
                {/* Equal size: both boxes take the earlier photo's aspect; each image is contained in it. */}
                <div className="grid min-w-0 place-items-center overflow-hidden rounded-lg bg-muted" style={{ aspectRatio: `${shown[0].width} / ${shown[0].height}` }}>
                  <Img id={p.id} width={p.width} height={p.height} label={alt(p)} thumb={false} eager fill />
                </div>
                <figcaption className="text-sm [overflow-wrap:anywhere]">{caption(p, i)}</figcaption>
              </figure>
            ))}
          </div>}
          {patient && (ctx.r === "bc" || ctx.r === "doctor") && <Button asChild variant="outline" className="min-h-[var(--target-clinical)]! justify-self-start"><Link href={`/pasien/${patient}/hasil?sebelum=${shown[0].id}&sesudah=${shown[1].id}`} prefetch={false} className="no-underline">Jadikan Gambar Hasil</Link></Button>}
        </div>
      )}
    </section>
  );
}

export function PhotoPanel({ ctx, path, photos, documents, upload, consent, consentText, compare, folded = false, initial, treatments, patient }: PanelProps) {
  const [all, setAll] = useState(false);
  const { groups, hidden } = groupByAngle(photos, all ? Infinity : SHOWN);
  const stored = (
    <>
      <div className="grid min-w-0 gap-4">
        {groups.map((g) => (
          <section key={g.angle} aria-label={`Foto ${ANGLE_LABEL[g.angle]}`} className="grid min-w-0 gap-2">
            <h3 className="m-0 text-sm font-semibold text-foreground">{`${ANGLE_LABEL[g.angle]} (${photos.filter((p) => p.angle === g.angle).length})`}</h3>
            <ul className="m-0 grid min-w-0 list-none grid-cols-2 gap-3 p-0 @min-[30em]:grid-cols-3 @min-[48em]:grid-cols-4">
              {g.photos.map((p) => {
                const q = p as PanelPhoto;
                const thumb = !!(p.thumb_width && p.thumb_height);
                return (
                  <li key={p.id} className="grid min-w-0 content-start gap-1">
                    <Img id={p.id} width={thumb ? p.thumb_width! : p.width} height={thumb ? p.thumb_height! : p.height} label={alt(p)} thumb={thumb}
                      href={{ url: src(p.id), label: `Buka ${alt(p)} ukuran penuh` }} />
                    <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{`${day(p)}${q.thisVisit ? " · kunjungan ini" : ""}`}{markText(p) && <span className="block font-medium text-foreground">{markText(p)}</span>}</span>
                    {q.markable && q.thisVisit && <MarkForm ctx={ctx} path={path} photo={p} treatments={treatments} label={alt(p)} />}
                    {q.nameable && <AreaForm ctx={ctx} path={path} media={p.id} area={p.area ?? null} label={alt(p)} />}
                    {q.removable && <Remove ctx={ctx} path={path} photo={p} />}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {hidden > 0 && <Button type="button" variant="ghost" className="min-h-[44px] justify-self-start" onClick={() => setAll(true)}>{`Lihat semua (${photos.length})`}</Button>}
      </div>
      {compare && photos.length >= 2 && <Compare ctx={ctx} photos={photos} initial={initial} patient={patient} />}
    </>
  );
  return (
    // Panel controls are ≥ 44 px at every width (52 px for the clinical ones: angle, camera, Simpan Foto, Bandingkan pickers).
    <div data-slot="foto-panel" className="@container grid min-w-0 gap-4">
      {upload && consent === false && (
        <div role="status" className="grid min-w-0 gap-1 rounded-lg border border-border bg-muted/40 p-3">
          <p className="m-0 font-medium text-foreground">Pasien belum memberi persetujuan foto klinis.</p>
          <p className={muted}>{consentText === undefined ? "Minta dokter, Beauty Consultant, atau front office mencatatnya dulu. Setelah itu foto dapat diambil."
            : consentText ? "Tunjukkan teks di bawah ke pasien. Setelah pasien setuju dan dicatat, foto dapat diambil."
            : "Teks persetujuan foto klinis belum diterbitkan. Minta Owner menerbitkannya di Privasi & Persetujuan."}</p>
          {consentText && <div className="mt-2 max-w-[72ch]"><GrantConsent ctx={ctx} patient={upload.patient} texts={{ clinical_photo: consentText }} active={[]} only="clinical_photo" path={path} /></div>}
        </div>
      )}
      {missingPhotos(treatments).map((x) => <p key={x} className={muted} data-slot="foto-belum-ada">{x}</p>)}
      {upload && consent === true && <Upload ctx={ctx} path={path} upload={upload} photos={photos} />}
      {photos.length === 0 ? <p className={muted}>{ctx.r === "bc" ? "Belum ada foto klinis yang dapat Anda lihat. Foto lain dibuka dokter atau perawat." : "Belum ada foto klinis."}</p> : folded
        ? <Disclosure summary={compare && photos.length >= 2 ? "Lihat foto dan Bandingkan" : "Lihat foto"} count={photos.length} className="[--target:var(--target-clinical)]"><div className="grid min-w-0 gap-4 pt-2">{stored}</div></Disclosure>
        : stored}
      {upload?.documents && <DocumentForm ctx={ctx} path={path} visit={upload.visit} />}
      {documents.length > 0 && (
        <section aria-label="Dokumen" className="grid min-w-0 gap-1">
          <h3 className="m-0 text-sm font-semibold text-foreground">Dokumen</h3>
          <ul className="m-0 grid min-w-0 list-none gap-0 p-0">
            {documents.map((d) => (
              <li key={d.id}>
                <a href={`${src(d.id)}?unduh=1`} className="inline-flex min-h-[44px] items-center text-sm font-medium text-foreground underline underline-offset-2 [overflow-wrap:anywhere]">{`Unduh ${d.file_name} · ${day(d)}`}</a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
