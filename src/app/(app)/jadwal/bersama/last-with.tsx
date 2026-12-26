"use client";
// Dokter utama (CF-9), then "Terakhir dengan Wulan Sari, 12 Nov 2026" beside the person field: a hint, chosen only when the person presses it.
import { startTransition, useActionState, useEffect } from "react";
import { Button } from "../../../../components/ui/button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { lastWithAction, type LastWithState } from "../actions";
import { wishParts } from "../../../../modules/patients/contact/words";
import { dateText } from "../labels";

export function LastWith({ ctx, branch, patient, version, staff, onPick }: { ctx: RenderedContext; branch: string; patient: string; version: string; staff: string; onPick: (id: string) => void }) {
  const [s, act] = useActionState<LastWithState, FormData>(lastWithAction, {});
  const { t, r, b } = ctx;
  useEffect(() => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ ctx_t: t, ctx_r: r, ctx_b: b, branch, patient, version })) f.set(k, v);
    startTransition(() => act(f));
  }, [act, t, r, b, branch, patient, version]);
  if (s.asked !== `${patient}|${version}` || !s.last) return null;
  const { main, last } = s.last;
  const pick = (x: { staffId: string; name: string; here: boolean }) => x.here && staff !== x.staffId && <Button type="button" variant="link" size="sm" className="px-0" onClick={() => onPick(x.staffId)}>{`Pilih ${x.name}`}</Button>;
  const away = (x: { here: boolean }) => (x.here ? "" : ". Tidak bisa untuk layanan ini di cabang ini");
  const wish = [s.wish?.special && "Tamu khusus", ...wishParts(s.wish)].filter(Boolean).join(" · "); // FF-6
  return (
    <div className="grid min-w-0 gap-1">
      {wish && <p data-slot="wishes" className="m-0 text-sm [overflow-wrap:anywhere]">{wish}</p>}
      {main && <p data-slot="main-doctor" className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 text-sm"><span className="min-w-0">{`Dokter utama ${main.name}${away(main)}.`}</span>{pick(main)}</p>}
      {last && last.staffId !== main?.staffId && (
        <span data-slot="last-with" className="flex min-w-0 flex-wrap items-center gap-x-2">
          <span className="min-w-0">{`${last.same ? "Terakhir" : "Layanan lain terakhir"} dengan ${last.name}, ${dateText(last.on)}${away(last)}.`}</span>{pick(last)}
        </span>
      )}
    </div>
  );
}
