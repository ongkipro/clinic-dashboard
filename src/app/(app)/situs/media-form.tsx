"use client";
// Foto Utama & Logo (HYG-AUDIT-10, PR-64, G-29; spec 17: tenant accent/logo/hero photo only). The file is re-encoded in the browser
// (preparePhoto: EXIF orientation applied, ≤ 2048 px, WebP or JPEG, so no camera or location data leaves the device) and only the result is
// sent; the server sniffs it again. Secondary buttons: Terbitkan stays the one prominent action of the screen.
import { startTransition, useActionState, useEffect, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { extension, preparePhoto } from "../pemeriksaan/_media/encode";
import { uploadSiteMediaAction, type SitusActionState } from "./actions";

const COPY = {
  hero: { title: "Foto Utama", button: "Unggah Foto Utama", hint: "Tampil besar di Beranda situs. Foto suasana klinik, bukan foto pasien atau hasil perawatan." },
  logo: { title: "Logo", button: "Unggah Logo", hint: "Tampil di samping nama klinik. JPEG, PNG, atau WebP; latar transparan didukung (SVG belum)." },
} as const;

function MediaRow({ ctx, kind, current }: { ctx: RenderedContext; kind: "hero" | "logo"; current: boolean }) {
  const id = useId();
  const [state, action, pending] = useActionState<SitusActionState, FormData>(uploadSiteMediaAction, {});
  const [prep, setPrep] = useState<{ blob: Blob; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => () => { if (prep) URL.revokeObjectURL(prep.url); }, [prep]);

  async function choose(file: File | undefined) {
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
      const p = await preparePhoto(file);
      // Where the canvas cannot write WebP it writes JPEG, which turns a transparent logo's background black: a PNG/WebP logo is then
      // sent as chosen (the server still sniffs it and refuses EXIF/XMP and anything over 5 MB).
      const blob = kind === "logo" && p.full.type === "image/jpeg" && file.type !== "image/jpeg" ? file : p.full;
      if (blob.size > 5_242_880) {
        setErr("Ukuran gambar maksimal 5 MB.");
        return;
      }
      setPrep({ blob, url: URL.createObjectURL(blob) });
    } catch {
      setErr("Gambar tidak dapat dibaca. Pilih gambar lain.");
    } finally {
      setBusy(false);
    }
  }
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!prep || pending) return;
    const f = new FormData(e.currentTarget);
    f.delete("pick");
    f.set("file", prep.blob, `${kind}.${prep.blob.type === "image/png" ? "png" : extension(prep.blob)}`);
    startTransition(() => action(f));
  }
  const c = COPY[kind];
  return (
    <form method="post" onSubmit={submit} aria-labelledby={`${id}-t`} className="grid min-w-0 gap-2 border-t border-[var(--separator)] pt-3 first-of-type:border-t-0 first-of-type:pt-0">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="kind" value={kind} />
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
        <h3 id={`${id}-t`} className="m-0 text-[0.9375rem] font-semibold">{c.title}</h3>
        <span className="text-[0.8125rem] text-[var(--label-2)]">{current ? "Terpasang" : "Belum ada"}</span>
      </div>
      <label htmlFor={`${id}-f`} className="sr-only">{`Pilih berkas ${c.title}`}</label>
      <input
        id={`${id}-f`}
        name="pick"
        type="file"
        accept="image/jpeg,image/png,image/webp"
        aria-describedby={`${id}-h`}
        onChange={(e) => void choose(e.currentTarget.files?.[0])}
        className="min-h-[var(--target)] w-full min-w-0 text-[0.875rem] file:mr-3 file:min-h-[var(--target)] file:rounded-[var(--radius-field)] file:border-0 file:bg-[var(--surface-2)] file:px-3 file:font-medium"
      />
      <p id={`${id}-h`} className="m-0 text-[0.8125rem] text-[var(--label-2)] [overflow-wrap:anywhere]">{c.hint}</p>
      {busy && <p role="status" className="m-0 text-[0.8125rem] text-[var(--label-2)]">Menyiapkan gambar…</p>}
      {err && <p role="alert" className="m-0 text-[0.875rem] text-[var(--danger)]">{err}</p>}
      {prep && (
        // eslint-disable-next-line @next/next/no-img-element -- a local preview (blob:) of the prepared image
        <img src={prep.url} alt={`Pratinjau ${c.title}`} className={kind === "logo" ? "h-12 w-auto max-w-[160px] object-contain" : "aspect-[3/2] w-full max-w-[20rem] rounded-[var(--radius-field)] object-cover"} />
      )}
      <Button type="submit" variant="secondary" aria-disabled={!prep || pending || busy} className="min-h-[var(--target)] justify-self-start max-md:w-full">
        {pending ? "Mengunggah…" : c.button}
      </Button>
      {(state.error || state.ok) && (
        <p role="status" className={`m-0 rounded-[var(--radius-field)] px-3.5 py-2.5 text-[0.875rem] ${state.error ? "bg-[var(--danger-soft)] text-[var(--danger)]" : "bg-[var(--success-soft)] text-[var(--success)]"}`}>
          {state.error ?? state.ok}
        </p>
      )}
    </form>
  );
}

export function SiteMediaForms({ ctx, heroPhoto, logo }: { ctx: RenderedContext; heroPhoto: boolean; logo: boolean }) {
  return (
    <section aria-labelledby="situs-media" className="grid w-full max-w-3xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-5 shadow-xs">
      <h2 id="situs-media" className="m-0 text-base font-semibold text-foreground">Foto Utama &amp; Logo</h2>
      <MediaRow ctx={ctx} kind="hero" current={heroPhoto} />
      <MediaRow ctx={ctx} kind="logo" current={logo} />
    </section>
  );
}
