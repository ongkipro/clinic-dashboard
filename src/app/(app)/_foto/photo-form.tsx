"use client";
// Tambah Foto / Ubah Foto of a staff member or a product (0636). The browser reads the chosen file and draws it again at 480 px (preparePhoto), so a file that is no picture
// or is damaged is refused here at once, with the reason under the field, and no camera or location data is sent. The server checks what arrives once more.
import { ImagePlus, TriangleAlert } from "lucide-react";
import { startTransition, useActionState, useEffect, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { photoUrl } from "../../../components/photo";
import { FileInput } from "../../../components/ui/file-input";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../components/ui/form-sheet";
import { FIELD_ERROR, FIELD_HINT, FIELD_LABEL } from "../../../components/ui/form-styles";
import type { RenderedContext } from "../../../modules/org/context/context";
import { photoAction, type PhotoState } from "../../../modules/org/photos/actions";
import { ConfirmSubmit } from "../kasir/confirm";
import { extension, preparePhoto } from "../pemeriksaan/_media/encode";

const TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_MB = 20; // of the chosen file; what is sent is a small copy

/** `file`: the photo of now. `name`: whose. A person's photo is shown round, as it stands in the lists. */
export function PhotoForm({ kind, id, name, file = null, ctx }: { kind: "staff" | "item"; id: string; name: string; file?: string | null; ctx: RenderedContext }) {
  const uid = useId();
  const [state, act, pending] = useActionState<PhotoState, FormData>(photoAction, {});
  const [prep, setPrep] = useState<{ blob: Blob; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  useEffect(() => () => { if (prep) URL.revokeObjectURL(prep.url); }, [prep]);
  const [seen, setSeen] = useState(state);
  if (seen !== state) { // saved: the next opening starts empty
    setSeen(state);
    if (state.ok) { setPrep(null); setWrong(null); }
  }

  async function choose(f: File | undefined) {
    setPrep(null);
    setWrong(null);
    if (!f) return;
    if (!TYPES.includes(f.type)) return setWrong("Berkas ini bukan foto JPEG, PNG, atau WebP. Pilih foto lain.");
    if (f.size > MAX_MB * 1024 * 1024) return setWrong(`Ukuran foto ini ${Math.ceil(f.size / 1024 / 1024)} MB. Paling besar ${MAX_MB} MB.`);
    setBusy(true);
    try {
      const { thumb } = await preparePhoto(f);
      setPrep({ blob: thumb, url: URL.createObjectURL(thumb) });
    } catch {
      setWrong("Foto ini rusak atau tidak bisa dibaca. Pilih foto lain.");
    } finally {
      setBusy(false);
    }
  }
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || busy) return;
    if (!prep) return setWrong((now) => now ?? "Pilih foto terlebih dahulu.");
    const f = new FormData(e.currentTarget);
    f.delete("pick");
    f.set("file", prep.blob, `foto.${extension(prep.blob)}`);
    startTransition(() => act(f));
  }
  const fields = <><ContextFields ctx={ctx} /><input type="hidden" name="kind" value={kind} /><input type="hidden" name="id" value={id} /></>;
  const shown = prep?.url ?? (file && photoUrl(file));
  return (
    <FormSheet label={file ? "Ubah Foto" : "Tambah Foto"} buttonLabel={`${file ? "Ubah" : "Tambah"} foto ${name}`} icon={<ImagePlus aria-hidden="true" />} answer={state}
      note={kind === "staff" ? "Terlihat oleh semua staf klinik ini. Tidak tampil di situs klinik." : "Terlihat oleh staf di katalog, stok, dan kasir. Tidak tampil di situs klinik."}>
      {(_key, fresh) => (
        <div className="grid min-w-0 gap-4">
          <div className="flex min-w-0 flex-wrap items-center gap-4">
            <span className={`grid size-24 shrink-0 place-items-center overflow-hidden border border-border bg-muted text-xs text-muted-foreground ${kind === "staff" ? "rounded-full" : "rounded-lg"}`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a local preview (blob:) or a picture behind the sign-in */}
              {shown ? <img src={shown} alt={prep ? `Pratinjau foto ${name}` : `Foto ${name}`} className="size-full object-cover" /> : "Belum ada"}
            </span>
            {file && !prep && (
              <form action={act} className="min-w-0">
                {fields}
                <ConfirmSubmit label="Hapus Foto" variant="outline" name="remove" value="1" pending={pending} ask={kind === "staff" ? `Hapus foto ${name}? Inisial namanya tampil lagi.` : `Hapus foto ${name}?`} />
              </form>
            )}
          </div>
          <form method="post" onSubmit={submit} aria-label={`Foto ${name}`} className="grid min-w-0 gap-4">
            {fields}
            <div className="grid min-w-0 gap-1.5">
              <label htmlFor={`${uid}-f`} className={FIELD_LABEL}>{file ? "Foto pengganti" : "Foto"}</label>
              <FileInput id={`${uid}-f`} name="pick" accept={TYPES.join(",")} aria-invalid={wrong ? true : undefined} aria-describedby={wrong ? `${uid}-w` : `${uid}-h`} onChange={(e) => void choose(e.currentTarget.files?.[0])} />
              {wrong ? <p id={`${uid}-w`} role="alert" className={FIELD_ERROR}><TriangleAlert aria-hidden="true" className="absolute top-px left-0 size-3.5" />{wrong}</p>
                : <p id={`${uid}-h`} role="status" className={FIELD_HINT}>{busy ? "Menyiapkan foto…" : `JPEG, PNG, atau WebP, paling besar ${MAX_MB} MB. Bagian tengahnya yang tampil.`}</p>}
            </div>
            {fresh && state.error && <FormNotice answer={state} />}
            <SheetButtons save={pending ? "Menyimpan…" : "Simpan Foto"} />
          </form>
        </div>
      )}
    </FormSheet>
  );
}
