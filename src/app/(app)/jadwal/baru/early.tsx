"use client";
// Too soon since the last treatment (rulebook 116, 0258): the days and the advised day, no reason and no clinical word. A warning: the booking stays possible.
import { startTransition, useActionState, useEffect } from "react";
import { shortNotice } from "../../../../modules/catalog/service/before-care";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { dateText } from "../labels";
import { earlyAction, type EarlyState } from "./early-action";

export function EarlyNotice({ ctx, patient, version, date, today }: { ctx: RenderedContext; patient: string; version: string; date: string; today: string }) {
  const [s, act] = useActionState<EarlyState, FormData>(earlyAction, {});
  const asked = [patient, version, date].join("|");
  const { t, r, b } = ctx;
  useEffect(() => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ ctx_t: t, ctx_r: r, ctx_b: b, patient, version, date })) f.set(k, v);
    startTransition(() => act(f));
  }, [act, t, r, b, patient, version, date]);
  if (s.asked !== asked) return null;
  const near = shortNotice(date, today, s.beforeDays ?? null);
  if (!s.early && near === null) return null;
  return (
    <div role="status" className="grid min-w-0 gap-2">
    {s.early && <p data-slot="early-warning" className="m-0 min-w-0 rounded-lg border border-warning/30 bg-warning-soft/55 p-3 text-sm [overflow-wrap:anywhere]">
      {s.early.other ? `Terlalu dekat dengan perawatan sebelumnya. Tanyakan ke dokter atau perawat. Disarankan mulai ${dateText(s.early.from)}. Janji tetap bisa dibuat.` : `Baru ${s.early.days} hari sejak perawatan ini terakhir dilakukan, disarankan mulai ${dateText(s.early.from)}. Janji tetap bisa dibuat.`}
    </p>}
    {near !== null && <p data-slot="before-hint" className="m-0 min-w-0 rounded-lg border border-border bg-muted/40 p-3 text-sm [overflow-wrap:anywhere]">
      {`Petunjuk sebelum tindakan layanan ini mulai ${s.beforeDays} hari sebelumnya, ${near === 0 ? "sedangkan janjinya hari ini" : `sedangkan janjinya ${near} hari lagi`}. Tanyakan ke dokter atau perawat. Janji tetap bisa dibuat.`}
    </p>}
    </div>
  );
}
