"use client";
// What a photo shows (0271; CLINICAL-26): chosen with a new photo, named or corrected on an old one. It decides who opens the photo, and says so.
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Disclosure } from "../../../../components/ui/disclosure";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_HINT, FIELD_LABEL } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { PhotoArea } from "../../../../modules/clinical/media/media";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { MediaState } from "./actions";
import { areaAction } from "./area-actions";
import { AREA_LABEL, type AreaChoice, areaReady } from "./labels";

const CHECK = "flex min-h-[var(--target-clinical)] min-w-0 cursor-pointer items-center gap-3 text-sm font-medium text-foreground [overflow-wrap:anywhere]";
/** `areas`: what the acting role may take. One area only: it is said, not asked. */
export function AreaField({ areas, value, onChange, disabled }: { areas: PhotoArea[]; value: AreaChoice; onChange: (v: AreaChoice) => void; disabled: boolean }) {
  const id = useId();
  const set = (x: Partial<AreaChoice>) => onChange({ ...value, ...x });
  if (areas.length < 2) return <p className={FIELD_HINT}>Peran Anda mengambil foto wajah saja. Foto badan diambil dokter atau perawat.</p>;
  return (
    <div className="grid min-w-0 gap-1">
      <span id={`${id}-l`} className={FIELD_LABEL}>Yang terlihat di foto</span>
      <FormSegmented clinical className="[&>button]:min-h-[var(--target-clinical)]" value={value.area} aria-labelledby={`${id}-l`} disabled={disabled}
        onValueChange={(v) => { if (v) set({ area: v as PhotoArea }); }} options={areas.map((a) => ({ value: a, label: AREA_LABEL[a] }))} />
      {value.area === "" && <p className={FIELD_HINT}>Pilih dulu, karena ini menentukan siapa yang dapat membuka fotonya.</p>}
      {value.area === "intimate" && (
        <div className="grid min-w-0 gap-1 pt-1">
          <p className={FIELD_HINT}>Hanya atas permintaan dokter. Setelah disimpan, hanya dokter yang menangani dan Penanggung Jawab Klinik yang dapat membukanya.</p>
          <label className={CHECK}><input type="checkbox" checked={value.agreed} disabled={disabled} onChange={(e) => set({ agreed: e.target.checked })} className="size-4 shrink-0 accent-primary" />Pasien sudah setuju secara lisan untuk foto ini</label>
          <label className={CHECK}><input type="checkbox" checked={value.noFace} disabled={disabled} onChange={(e) => set({ noFace: e.target.checked })} className="size-4 shrink-0 accent-primary" />Wajah pasien tidak terlihat</label>
          <label htmlFor={`${id}-c`} className={FIELD_LABEL}>Pendamping yang jenis kelaminnya sama</label>
          <FormSelect clinical id={`${id}-c`} value={value.companion} disabled={disabled} onValueChange={(v) => set({ companion: v as AreaChoice["companion"] })}>
            <option value="" disabled>Tanyakan ke pasien</option>
            <option value="present">Pendamping hadir</option>
            <option value="declined">Pasien tidak perlu pendamping</option>
          </FormSelect>
          {!areaReady(value) && <p className={FIELD_HINT}>Lengkapi ketiganya sebelum menyimpan foto.</p>}
        </div>
      )}
    </div>
  );
}

/** Names or corrects the area of one photo. */
export function AreaForm({ ctx, path, media, area, label }: { ctx: RenderedContext; path: string; media: string; area: PhotoArea | null; label: string }) {
  const [s, act] = useActionState<MediaState, FormData>(areaAction, {});
  return (
    <Disclosure summary={area ? AREA_LABEL[area] : "Belum ditandai"}>
      <AreaFields key={`a${s.n ?? 0}`} ctx={ctx} path={path} media={media} area={area} label={label} act={act} s={s} />
    </Disclosure>
  );
}
function AreaFields({ ctx, path, media, area, label, act, s }: { ctx: RenderedContext; path: string; media: string; area: PhotoArea | null; label: string; act: (f: FormData) => void; s: MediaState }) {
  const id = useId();
  const [key] = useState(() => crypto.randomUUID()); // a known answer remounts the fields (n)
  return (
    <form action={act} aria-label={`Yang terlihat di ${label}`} className="grid min-w-0 gap-2 pt-1">
      <ContextFields ctx={ctx} /><input type="hidden" name="key" value={key} />
      <input type="hidden" name="path" value={path} /><input type="hidden" name="media" value={media} />
      <label htmlFor={`${id}-a`} className={FIELD_LABEL}>Yang terlihat di foto</label>
      <FormSelect clinical id={`${id}-a`} name="area" required defaultValue={s.values?.area ?? area ?? ""}>
        <option value="" disabled>Pilih</option>
        {(Object.keys(AREA_LABEL) as PhotoArea[]).map((a) => <option key={a} value={a}>{AREA_LABEL[a]}</option>)}
      </FormSelect>
      <p className={FIELD_HINT}>Beauty Consultant selalu melihat foto wajah; foto badan hanya bila klinik mengizinkannya. Foto area pribadi hanya untuk dokter yang menangani dan Penanggung Jawab Klinik.</p>
      <SubmitButton variant="outline" pendingLabel="Menyimpan…" className="min-h-[var(--target-clinical)] justify-self-start">Simpan Tanda</SubmitButton>
      <FormNotice answer={s} />
    </form>
  );
}
