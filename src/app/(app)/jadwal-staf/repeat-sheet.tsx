"use client";
// "Ulangi Sampai" (JDW-02): the saved week, or two weeks in turn, over the weeks after it. First the outcome per week, then one press saves all of them or none.
// The form sends which week, until when and for whom; the server reads the hours itself (repeat.ts).
import { useActionState, useEffect, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "../../../components/ui/drawer";
import { Field } from "../../../components/ui/field";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { SheetButtons } from "../../../components/ui/form-sheet";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { repeatAction, type RepeatState } from "./actions";
import { Conflicts } from "./conflicts";
import { nf, weekLabel } from "./labels";
import type { RepeatPlan } from "./repeat";
import { addDays, REPEAT_WEEKS, willFill } from "./week-copy";

const left = (w: RepeatPlan["weeks"][number]) => [
  w.clash > 0 && `${w.clash} bentrok`, w.kept > 0 && `${w.kept} sudah terisi`, w.leave > 0 && `${w.leave} cuti atau izin`, w.closed > 0 && `${w.closed} libur cabang`, w.gone > 0 && `${w.gone} setelah hari kerja terakhir`,
].filter(Boolean).join(" · ");

function Outcome({ plan, ref }: { plan: RepeatPlan; ref: React.Ref<HTMLDivElement> }) {
  // a clashing day is never filled, so it is not promised either
  const clash = plan.weeks.reduce((n, w) => n + w.clash, 0);
  const fills = willFill(plan);
  return (
    <div ref={ref} tabIndex={-1} role="group" aria-labelledby="repeat-total" aria-describedby={plan.clash.length > 0 ? "repeat-clash" : undefined} className="grid min-w-0 gap-3 outline-none" data-slot="repeat-plan">
      <div className="grid gap-1">
        <h3 id="repeat-total" className="m-0 text-sm font-semibold">{fills > 0 ? `${nf(fills)} hari kerja akan diisi` : clash > 0 ? "Semua hari kosong bentrok, jadi tidak ada yang bisa diisi" : "Tidak ada hari kosong yang perlu diisi"}</h3>
        {plan.weeks.some(left) && <p className="m-0 text-xs text-muted-foreground">Angka kecil: hari yang dibiarkan seperti sekarang.</p>}
      </div>
      <ul aria-label="Hasil per minggu" className="m-0 grid min-w-0 list-none divide-y divide-border rounded-lg border border-border p-0">
        {plan.weeks.map((w) => (
          <li key={w.week} className="grid min-w-0 gap-0.5 px-3 py-2 text-sm">
            <span className="flex min-w-0 flex-wrap justify-between gap-x-3"><span className="tabular-nums">{weekLabel(w.week)}</span><span className="font-semibold tabular-nums">{w.copied > w.clash ? `${nf(w.copied - w.clash)} akan diisi` : "Tidak ada yang diisi"}</span></span>
            {left(w) && <span className="text-xs text-muted-foreground tabular-nums">{left(w)}</span>}
          </li>
        ))}
      </ul>
      {plan.clash.length > 0 && (
        <div className="grid min-w-0 gap-2 text-sm">
          <p id="repeat-clash" className="m-0 font-semibold text-warning">{`${clash} hari bentrok dengan cabang lain`}</p>
          {/* every one of them: the tick below agrees to these days; no tick when nothing else is left to fill */}
          <ul aria-label="Hari yang bentrok" tabIndex={0} className="m-0 grid max-h-56 min-w-0 gap-1 overflow-y-auto pl-5 focus-visible:outline-2 focus-visible:outline-ring">
            {plan.clash.map((t) => <li key={t} className="[overflow-wrap:anywhere]">{t}</li>)}
          </ul>
          {fills > 0 && <label className="flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-2">
            <input type="checkbox" name="lewati" value={plan.left} className="size-4 shrink-0 accent-primary" />
            <span className="min-w-0 [overflow-wrap:anywhere]">Biarkan hari yang bentrok kosong, isi yang lain</span>
          </label>}
        </div>
      )}
    </div>
  );
}

const endOfMonth = (d: string) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).toISOString().slice(0, 10);

type Props = { ctx: RenderedContext; branch: string; week: string; before: boolean; staff: string[] };
/** `week`: the last week that is repeated. `before`: the week before it has hours too, so two weeks can take turns. */
export function RepeatSheet({ open, onOpenChange, ...p }: Props & { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Ulangi jadwal</DrawerTitle>
          <DrawerDescription>{`Hanya hari kosong yang diisi, untuk ${p.staff.length} staf yang tampil.`}</DrawerDescription>
        </DrawerHeader>
        <div data-slot="sheet-body" className="grid min-h-0 min-w-0 overflow-y-auto px-4"><RepeatForm {...p} /></div>
      </DrawerContent>
    </Drawer>
  );
}

// It lives as long as the sheet is open, so each opening starts without an answer: the roster or a leave may have changed meanwhile.
function RepeatForm({ ctx, branch, staff, ...p }: Props) {
  const [state, act, pending] = useActionState<RepeatState, FormData>(repeatAction, {});
  const [{ week, before }] = useState({ week: p.week, before: p.before }); // as opened: saving can fill the week on the page, which then is the last one with hours
  const first = addDays(week, 7), max = addDays(week, 7 * REPEAT_WEEKS + 6);
  const [pair, setPair] = useState("1");
  const [to, setTo] = useState(endOfMonth(first));
  const fresh = state.of === `${week}|${pair}|${to}`; // an answer belongs to the inputs it was made for
  const plan = fresh ? state.plan : undefined;
  const outcome = useRef<HTMLDivElement>(null), answer = useRef<HTMLDivElement>(null);
  const fills = plan ? willFill(plan) : 0;
  // The pressed button makes way for another one, so the focus goes to what it brought. A refusal beside a plan that can be saved keeps its button and is an alert.
  useEffect(() => { if (state.n && !(state.error && state.plan && willFill(state.plan) > 0)) (outcome.current ?? answer.current)?.focus(); }, [state]);
  return (
    <form action={act} aria-label="Ulangi jadwal" className="group/repeat grid min-w-0 content-start gap-4">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="branch" value={branch} />
      <input type="hidden" name="week" value={week} />
      {staff.map((s) => <input key={s} type="hidden" name="staff" value={s} />)}
      <input type="hidden" name="pola" value={pair} />
      <input type="hidden" name="seen" value={plan?.seen ?? ""} />
      {before && <Field label="Yang diulang" help={pair === "1" ? weekLabel(week) : `${weekLabel(addDays(week, -7))}, lalu ${weekLabel(week)}, bergantian.`}>
        {(c) => <FormSegmented {...c} aria-label="Yang diulang" value={pair} onValueChange={setPair} options={[{ value: "1", label: "Satu minggu" }, { value: "2", label: "Dua minggu bergantian" }]} />}
      </Field>}
      {!before && <p className="m-0 text-sm">{`Yang diulang: ${weekLabel(week)}.`}</p>}
      <Field label="Sampai tanggal" help={`Paling jauh ${REPEAT_WEEKS} minggu.`}>{(c) => <FormDatePicker {...c} name="sampai" value={to} onValueChange={setTo} min={first} max={max} sheetTitle="Ulangi sampai tanggal" />}</Field>
      <div ref={answer} tabIndex={-1} data-slot="repeat-answer" className="grid min-w-0 gap-4 outline-none empty:hidden">
        {(state.ok || (fresh && state.error)) && <FormNotice answer={state} />}{/* what was saved stays said; it names its own last day */}
        {fresh && state.conflicts && <Conflicts s={state} />}
      </div>
      {plan && <Outcome key={plan.seen + plan.left} plan={plan} ref={outcome} />}
      <SheetButtons>
        {/* the box itself can be out of sight above; the form reads it, so a list that is drawn again asks again */}
        {plan && fills > 0 && plan.clash.length > 0 && <p data-slot="clash-first" className="m-0 hidden text-sm text-warning group-has-[[name=lewati]:not(:checked)]/repeat:block">Centang dulu kotak bentrok di atas.</p>}
        {fills > 0
          ? <SubmitButton key="simpan" size="lg" name="langkah" value="simpan" aria-disabled={pending}>Simpan Semua Minggu</SubmitButton>
          : <SubmitButton key="lihat" size="lg" name="langkah" value="lihat" pendingLabel="Menghitung…" aria-disabled={pending}>Lihat Hasilnya</SubmitButton>}
      </SheetButtons>
    </form>
  );
}
