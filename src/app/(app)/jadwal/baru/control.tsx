"use client";
// Janji Baru: the control visits the treatment room asked for this patient. A ticked one is settled by the appointment, in the same save (0280).
// Coming from Permintaan Kontrol the request is ticked already; otherwise the person decides, because the appointment may be for something else.
import { startTransition, useActionState, useEffect, useState } from "react";
import { FIELD_HINT, FIELD_LABEL } from "../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { dateText } from "../labels";
import { controlChoicesAction, type ControlState } from "./control-action";

/** `answers` counts the answers of the form: after a refusal the list is read again, since somebody else may have settled a request. */
export function ControlChoices({ ctx, branch, patient, form, preset, answers }: { ctx: RenderedContext; branch: string; patient: string; form: string; preset?: string; answers: number }) {
  const [s, act] = useActionState<ControlState, FormData>(controlChoicesAction, {});
  const [ticked, setTicked] = useState<string[]>(preset ? [preset] : []);
  const { t, r, b } = ctx;
  useEffect(() => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ ctx_t: t, ctx_r: r, ctx_b: b, patient, branch })) f.set(k, v);
    startTransition(() => act(f));
  }, [act, t, r, b, patient, branch, answers]);
  // not read yet: a save that comes first still settles the request the person came for; the database checks it
  if (s.asked !== patient) return preset ? <input type="hidden" form={form} name="control" value={preset} /> : null;
  if (s.failed) return <p role="status" className="m-0 text-sm text-muted-foreground">Permintaan kontrol pasien ini belum dapat ditampilkan. Janji tetap bisa dibuat, lalu selesaikan permintaannya di Permintaan Kontrol.</p>;
  const list = s.requests ?? [];
  const gone = preset && !list.some((x) => x.id === preset);
  if (list.length === 0 && !gone) return null;
  return (
    <div role="group" aria-label="Kontrol yang diminta ruang tindakan" data-slot="control-choices" className="grid min-w-0 gap-1">
      {gone && <p role="status" className="m-0 text-sm">Permintaan kontrol ini sudah diselesaikan. Periksa dulu janji pasien sebelum membuat janji baru.</p>}
      {list.length > 0 && (
        <>
          <p className={FIELD_LABEL}>Kontrol yang diminta ruang tindakan</p>
          {list.map((x) => (
            <label key={x.id} className="flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" form={form} name="control" value={x.id} checked={ticked.includes(x.id)} className="size-4 shrink-0 accent-primary"
                onChange={(e) => { const on = e.target.checked; setTicked((now) => (on ? [...now, x.id] : now.filter((i) => i !== x.id))); }} />
              <span className="min-w-0 [overflow-wrap:anywhere]">{`${x.treatment} ${dateText(x.treatedOn)}, diminta kembali ${dateText(x.wantedOn)}`}</span>
            </label>
          ))}
          <p className={FIELD_HINT}>Centang bila janji ini untuk kontrol itu. Permintaannya selesai saat janji disimpan.</p>
        </>
      )}
    </div>
  );
}
