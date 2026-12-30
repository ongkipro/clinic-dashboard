"use client";
// FF-4 (PR-71, UX-6): what a walk-in can have now. "Bisa mulai 13.15 dengan Wulan Sari, Ruang B", at most one time per person; or an honest "penuh" with what
// comes next here and at the other branches. The first offer is chosen already; nothing is reserved before Catat Datang is pressed.
import { startTransition, useActionState, useEffect } from "react";
import { CHOICE } from "../jadwal/labels";
import { FormNotice } from "../../../components/ui/form-notice";
import { Notice } from "../../../components/ui/notice";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { Offer } from "../../../modules/visits/walk-in/walk-in";
import { placesAction, type PlacesState } from "./actions";
import { time, ZONE } from "./labels";

export const placeText = (o: Offer) => `dengan ${o.name || "petugas"}${o.room ? `, ${o.room}` : ""}`;
// Read again for another service and after each answer of the form: a place that went meanwhile leaves the list.
export function usePlaces(ctx: RenderedContext, branch: string, tz: string, version: string, answers: number): PlacesState {
  const [s, act] = useActionState<PlacesState, FormData>(placesAction, {});
  const { t, r, b } = ctx;
  const asked = `${version}|${answers}`;
  useEffect(() => {
    if (!version) return;
    const f = new FormData();
    for (const [k, v] of Object.entries({ ctx_t: t, ctx_r: r, ctx_b: b, at: branch, version, tz, asked })) f.set(k, v);
    startTransition(() => act(f));
  }, [act, t, r, b, branch, version, tz, asked]);
  return version && s.asked === asked ? s : {};
}

export function WalkInPlaces({ state, tz, picked, onPick }: { state: PlacesState; tz: string; picked?: Offer; onPick: (v: string) => void }) {
  if (state.error) return <FormNotice answer={state} />;
  if (!state.places) return <p role="status" className="m-0 text-sm text-muted-foreground">Mencari waktu yang kosong…</p>;
  const { offers, later, elsewhere } = state.places;
  if (offers.length > 0) return (
    <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
      <legend className="mb-1 p-0 text-sm font-medium">Bisa mulai</legend>
      <div className="grid min-w-0 gap-2 @t3/page:grid-cols-2">
        {offers.map((o) => (
          <label key={o.staffId} className={CHOICE}>
            <input type="radio" name="walk-in-place" value={o.staffId} checked={o === picked} onChange={() => onPick(`${o.startsAt.toISOString()}|${o.staffId}`)} className="shrink-0" />
            <span className="min-w-0 text-sm [overflow-wrap:anywhere]"><span className="font-semibold tabular-nums">{time(o.startsAt, tz)}</span>{` ${placeText(o)}`}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
  const day = (d: Date, zone: string) => `${new Intl.DateTimeFormat("id-ID", { timeZone: zone, weekday: "long", day: "numeric", month: "short" }).format(d)}, ${time(d, zone)} ${ZONE[zone] ?? ""}`.trim();
  return (
    <Notice tone="todo" role="status">
      <div className="grid min-w-0 gap-1 font-normal text-foreground">
        <p className="m-0 font-medium">Penuh. Tidak ada yang bisa mulai dalam 2 jam.</p>
        <p className="m-0">{later.length > 0 ? `Di cabang ini paling cepat: ${later.map((d) => day(d, tz)).join("; ")}.` : "Di cabang ini belum ada waktu kosong sampai 7 hari ke depan."}</p>
        {elsewhere.length > 0 && <p className="m-0">{`Cabang lain: ${elsewhere.slice(0, 3).map((x) => `${x.name} ${day(x.startsAt, x.timezone)}`).join("; ")}.`}</p>}
      </div>
    </Notice>
  );
}
