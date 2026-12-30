"use client";
// Foto Utama & Logo (HYG-AUDIT-10, PR-64, G-29; spec 17: tenant accent/logo/hero photo only). The file is re-encoded in the browser
// (preparePhoto: EXIF orientation applied, ≤ 2048 px, WebP or JPEG, so no camera or location data leaves the device) and only the result is
// sent; the server sniffs it again. The upload button comes with the preview: before a file is chosen there is nothing to send. Outline buttons: Terbitkan stays the one prominent action of the screen.
import { Upload } from "lucide-react";
import { startTransition, useActionState, useEffect, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormSection } from "../../../components/templates/form-page";
import { Button } from "../../../components/ui/button";
import { FileInput } from "../../../components/ui/file-input";
import { FormNotice } from "../../../components/ui/form-notice";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { RenderedContext } from "../../../modules/org/context/context";
import { ConfirmSubmit } from "../kasir/confirm";
import { extension } from "../pemeriksaan/_media/encode";
import { selectedPhoto } from "./selected-photo";
import { removeSiteMediaAction, uploadSiteMediaAction, type SitusActionState } from "./actions";

const TREATMENT_SIDE = 1120; // the photo of one treatment: one file for every screen, no second copy
const PHONE_SIDE = 960; // the copy of the main photo that phones load
const COPY = {
  hero: {
    title: "Foto Utama",
    button: "Unggah Foto Utama",
    replace: "Ganti Foto Utama",
    alt: "Foto utama sekarang",
    removeLabel: "Hapus Foto Utama",
    removeAsk: "Hapus foto utama? Situs yang tayang berubah setelah diterbitkan lagi.",
    hint: "Tampil besar di Beranda situs. Foto suasana klinik, bukan foto pasien atau hasil perawatan.",
  },
  logo: {
    title: "Logo",
    button: "Unggah Logo",
    replace: "Ganti Logo",
    alt: "Logo sekarang",
    removeLabel: "Hapus Logo",
    removeAsk: "Hapus logo? Situs yang tayang berubah setelah diterbitkan lagi.",
    hint: "Tampil di samping nama klinik. JPEG, PNG, atau WebP; latar transparan boleh, SVG belum bisa.",
  },
} as const;

/** The file of a stored photo; the preview route shows it to who may work on the site, also before it is published. */
export const storedPhoto = (ref: string | null | undefined) => ref?.split("/").at(-1) ?? null;
export const SitePhoto = ({ file, alt, className }: { file: string; alt: string; className?: string }) => (
  // eslint-disable-next-line @next/next/no-img-element -- a file of the clinic behind the session, no loader
  <img src={`/situs/pratinjau/berkas/${file}`} alt={alt || "Foto perawatan"} className={className ?? "aspect-[3/2] w-full max-w-[20rem] rounded-[var(--radius-field)] object-cover"} />
);

function MediaRow({ ctx, kind, current }: { ctx: RenderedContext; kind: "hero" | "logo"; current: string | null }) {
  const id = useId();
  const [state, action, pending] = useActionState<SitusActionState, FormData>(uploadSiteMediaAction, {});
  const [rmState, rmAction, rmPending] = useActionState<SitusActionState, FormData>(removeSiteMediaAction, {});
  const [prep, setPrep] = useState<{ blob: Blob; small: Blob | null; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => () => { if (prep) URL.revokeObjectURL(prep.url); }, [prep]);

  async function choose(input: HTMLInputElement) {
    const file = input.files?.[0];
    setBusy(false);
    setErr(null);
    setPrep(null);
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setErr("Pilih gambar JPEG, PNG, atau WebP.");
      return;
    }
    setBusy(true);
    try {
      // lazy: the logo reuses the photo encoder (2048 px side, plus an unused thumbnail); upgrade = a 512 px logo encode.
      const p = await selectedPhoto(input, file, PHONE_SIDE);
      if (!p) return;
      setBusy(false);
      // Where the canvas cannot write WebP it writes JPEG, which turns a transparent logo's background black: a PNG/WebP logo is then
      // sent as chosen (the server still sniffs it and refuses EXIF/XMP and anything over 5 MB).
      const blob = kind === "logo" && p.full.type === "image/jpeg" && file.type !== "image/jpeg" ? file : p.full;
      if (blob.size > 5_242_880) {
        setErr("Ukuran gambar maksimal 5 MB.");
        return;
      }
      setPrep({ blob, small: kind === "hero" ? p.thumb : null, url: URL.createObjectURL(blob) });
    } catch {
      setErr("Gambar ini tidak utuh atau tidak bisa dibaca. Pilih gambar lain.");
      setBusy(false);
    }
  }
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || busy) return;
    if (!prep) {
      setErr((now) => now ?? "Pilih gambar terlebih dahulu.");
      return;
    }
    const f = new FormData(e.currentTarget);
    f.delete("pick");
    f.set("file", prep.blob, `${kind}.${prep.blob.type === "image/png" ? "png" : extension(prep.blob)}`);
    if (prep.small) f.set("small", prep.small, `hero-kecil.${extension(prep.small)}`);
    startTransition(() => action(f));
  }
  const c = COPY[kind];
  const file = storedPhoto(current);
  const imgClass = kind === "logo" ? "h-12 w-auto max-w-[160px] object-contain" : "aspect-[3/2] w-full max-w-[20rem] rounded-[var(--radius-field)] object-cover";
  return (
    <div role="group" aria-labelledby={`${id}-t`} className="grid min-w-0 gap-x-6 gap-y-3 @min-[36rem]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <div className="grid min-w-0 content-start gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 id={`${id}-t`} className="m-0 text-sm font-medium">{c.title}</h3>
          <StatusBadge tone={file ? "success" : "neutral"}>{file ? "Terpasang" : "Belum ada"}</StatusBadge>
        </div>
        <p id={`${id}-h`} className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{c.hint}</p>
      </div>
      <div className="grid min-w-0 content-start gap-3">
        {file && !prep && <SitePhoto file={file} alt={c.alt} className={imgClass} />}
        <form method="post" onSubmit={submit} className="grid min-w-0 content-start gap-3">
          <ContextFields ctx={ctx} />
          <input type="hidden" name="kind" value={kind} />
          <label htmlFor={`${id}-f`} className={file ? "text-sm font-medium" : "sr-only"}>{file ? c.replace : `Pilih berkas ${c.title}`}</label>
          <FileInput id={`${id}-f`} name="pick" accept="image/jpeg,image/png,image/webp" aria-describedby={`${id}-h`}
            onChange={(e) => void choose(e.currentTarget)} />
          {busy && <p role="status" className="m-0 text-sm text-muted-foreground">Menyiapkan gambar…</p>}
          {err && <p role="alert" className="m-0 text-sm text-destructive">{err}</p>}
          {prep && (
            // eslint-disable-next-line @next/next/no-img-element -- a local preview (blob:) of the prepared image
            <img src={prep.url} alt={`Pratinjau ${c.title}`} className={imgClass} />
          )}
          {prep && (
            <Button type="submit" variant="outline" aria-disabled={pending || busy} aria-busy={pending || undefined} className="justify-self-start max-md:w-full">
              <Upload aria-hidden="true" />
              {pending ? "Mengunggah…" : c.button}
            </Button>
          )}
          <FormNotice answer={state} />
        </form>
        {file && (
          <form action={rmAction} className="grid min-w-0 content-start gap-2">
            <ContextFields ctx={ctx} />
            <input type="hidden" name="kind" value={kind} />
            <input type="hidden" name="seen" value={current ?? ""} />
            <ConfirmSubmit label="Hapus" ariaLabel={c.removeLabel} pending={rmPending} ask={c.removeAsk} />
          </form>
        )}
        <FormNotice answer={rmState} />
      </div>
    </div>
  );
}

/** The photo of one treatment, inside the form of its text: `onReady` gets the prepared picture, or null. */
export function TreatmentPhotoPick({ label, onReady }: { label: string; onReady: (b: Blob | null) => void }) {
  const id = useId();
  const [url, setUrl] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  async function choose(input: HTMLInputElement) {
    const file = input.files?.[0];
    onReady(null);
    setUrl(null);
    setNote(null);
    if (!file) return;
    try {
      const photo = await selectedPhoto(input, file, TREATMENT_SIDE);
      if (!photo) return;
      onReady(photo.thumb);
      setUrl(URL.createObjectURL(photo.thumb));
    } catch {
      setNote("Gambar ini tidak utuh atau tidak bisa dibaca. Pilih gambar lain.");
    }
  }
  return (
    <div className="grid min-w-0 gap-2">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <FileInput id={id} name="pick" accept="image/jpeg,image/png,image/webp" aria-describedby={`${id}-h`} onChange={(e) => void choose(e.currentTarget)} />
      <p id={`${id}-h`} className="m-0 text-xs text-muted-foreground">Foto ruang, alat, atau suasana. Bukan foto pasien atau hasil perawatan.</p>
      {note && <p role="alert" className="m-0 text-sm text-destructive">{note}</p>}
      {/* eslint-disable-next-line @next/next/no-img-element -- a local preview (blob:) of the prepared photo */}
      {url && <img src={url} alt="Pratinjau foto perawatan" className="aspect-[3/2] w-full max-w-[20rem] rounded-[var(--radius-field)] object-cover" />}
    </div>
  );
}

export function SiteMediaForms({ ctx, heroPhoto, logo }: { ctx: RenderedContext; heroPhoto: string | null; logo: string | null }) {
  return (
    <FormSection title="Foto Utama & Logo" description="Pilih berkas, lihat pratinjaunya, lalu unggah. Tampil di situs setelah diterbitkan.">
      <MediaRow ctx={ctx} kind="hero" current={heroPhoto} />
      <MediaRow ctx={ctx} kind="logo" current={logo} />
    </FormSection>
  );
}
