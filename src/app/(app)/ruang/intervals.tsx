// The time between treatments on Ceklis Tindakan (rulebook 116, 0258): a warning when this one comes sooner than the responsible doctor confirmed, the last
// treatment that wounded the skin, and the reason somebody wrote. Nothing is shown when nothing was confirmed. It never holds the start.
import "server-only";
import Link from "next/link";
import { cache } from "react";
import { Button } from "../../../components/ui/button";
import { Notice } from "../../../components/ui/notice";
import type { VisitIntervals } from "../../../modules/treatment/intervals";
import { visitIntervals } from "../../../modules/treatment/intervals";
import { CLINICAL_CONTROL } from "./labels";
import { own } from "./own";
import { day } from "./record-text";

export const loadIntervals = cache((visit: string) => own("intervals", (db) => visitIntervals(db, visit)));

const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
/** A different treatment before this one (0344). The app does not know the area, so the text says it. */
export const pairText = (p: VisitIntervals["pairs"][string]) => `${p.name} terakhir ${p.days === 0 ? "hari ini" : `${p.days} hari lalu`} (${day(p.last_on)}). Untuk area yang sama disarankan mulai ${day(p.from)}. Dokter yang memutuskan.`;
export function IntervalNotes({ n, item }: { n: VisitIntervals | null; item: string }) {
  const e = n?.early[item];
  const skin = n?.skin;
  const p = n?.pairs?.[item];
  if (!e && !p) return skin ? <p className={muted}>{`Perawatan kulit terakhir: ${skin.name}, ${day(skin.on)}.`}</p> : null;
  return (
    <Notice tone="safety" role="region" aria-label="Jarak perawatan">
      <div className="grid min-w-0 gap-1 font-normal text-foreground">
        {e && <p className="m-0 font-medium">{`Baru ${e.days} hari sejak perawatan ini terakhir dilakukan, disarankan mulai ${day(e.from)}.`}</p>}
        {p && <p className="m-0 font-medium">{pairText(p)}</p>}
        {skin && skin.name !== p?.name && <p className="m-0">{`Perawatan kulit terakhir: ${skin.name}, ${day(skin.on)}.`}</p>}
        <p className="m-0">Tindakan tetap bisa dimulai. Tulis alasannya di bawah.</p>
      </div>
    </Notice>
  );
}
export function EarlyReason({ n, item }: { n: VisitIntervals | null; item: string }) {
  const r = n?.reasons[item];
  return r ? <p className={muted}>{`Dilakukan ${r.days} hari setelah yang terakhir. Alasan (${r.by}): ${r.reason}`}</p> : null;
}
export async function FillerCard({ visit, item }: { visit: string; item: string }) {
  return (await loadIntervals(visit))?.filler.includes(item) ? <Button asChild variant="outline" className={`${CLINICAL_CONTROL} justify-self-start`}><Link href={`/ruang/${visit}/kartu-filler`} prefetch={false} className="no-underline">Cetak Kartu Filler</Link></Button> : null;
}
