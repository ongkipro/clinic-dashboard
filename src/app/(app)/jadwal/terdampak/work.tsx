"use client";
// The buttons of Janji Terdampak (FF-2). Each sends its rendered context and one idempotency key; a row that is done leaves its group, so the answer is
// written at the top of the page (Announcement). The other times ask first: the question names the new time and what happens to the DP.
import { ArrowRight } from "lucide-react";
import { startTransition, useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { PersonCell } from "../../../../components/templates/person";
import { RowList } from "../../../../components/templates/templates";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "../../../../components/ui/alert-dialog";
import { useAnnounce } from "../../../../components/ui/announcer";
import { Button } from "../../../../components/ui/button";
import { Checkbox } from "../../../../components/ui/checkbox";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { DepositResult } from "../../../../modules/scheduling/appointments/appointments";
import { endOutageAction, moveAction, noteAction, swapPlaceAction, takeOverAction, type WorkState } from "./actions";

type Action = (prev: WorkState, f: FormData) => Promise<WorkState>;
function useWork(action: Action, after?: () => void) {
  const say = useAnnounce();
  const [s, act, pending] = useActionState<WorkState, FormData>(async (prev, f) => {
    const r = await action(prev, f);
    if (r.ok) { say(r.ok); after?.(); }
    return r;
  }, {});
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const f = new FormData(e.currentTarget);
    startTransition(() => act(f));
  };
  return { s, pending, n: s.n ?? 0, act, onSubmit };
}
const Hidden = ({ of }: { of: Record<string, string> }) => Object.entries(of).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />);

export type SwapRow = { id: string; name: string; mrn: string; when: string; what: string; here: boolean; to: string; free: string[] };
/** The rows a colleague (or another place) can take, all ticked: one press hands over what is ticked. */
export function SwapForm({ ctx, branch, today, staff, word, rows, people }: {
  ctx: RenderedContext; branch: string; today: string; staff: boolean; word: string; rows: SwapRow[]; people: { id: string; name: string }[];
}) {
  const { s, pending, n, act, onSubmit } = useWork(staff ? takeOverAction : swapPlaceAction);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set()); // what was unticked, so a row that comes in later is ticked too
  const [who, setWho] = useState("");
  const id = useId();
  const on = rows.filter((r) => !off.has(r.id));
  const chosen = people.some((p) => p.id === who) ? who : "";
  const can = (p: string) => on.filter((r) => r.free.includes(p)).length;
  const flip = (r: string) => setOff((x) => { const y = new Set(x); if (!y.delete(r)) y.add(r); return y; });
  return (
    <form action={act} onSubmit={onSubmit} aria-label={staff ? "Ganti petugas" : `Pindah ${word}`} className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key key={n} /><Hidden of={{ cabang: branch, hari_ini: today }} />{staff && <input type="hidden" name="petugas" value={chosen} />}
      {on.map((r) => <input key={r.id} type="hidden" name="id" value={r.id} />)}
      <RowList label={staff ? "Bisa diganti" : "Bisa pindah tempat"}>
        {rows.map((r) => (
          <li key={r.id} className="flex min-w-0 items-center gap-3 px-[16px] py-3">
            <Checkbox checked={!off.has(r.id)} onCheckedChange={() => flip(r.id)} aria-label={`Pilih ${r.name} ${r.when}`} />
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
              <span className="tabular shrink-0 text-sm font-medium @t2/page:min-w-[11em]">{r.when}</span>
              <div className="min-w-0 flex-[1_1_12rem]"><PersonCell name={r.name} href={`/jadwal/${r.id}`} detail={`${r.mrn} · ${r.what}`} badge={r.here ? <StatusBadge tone="success">Sudah datang</StatusBadge> : undefined} /></div>
              <span className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground @t3/page:w-[18em]"><ArrowRight aria-hidden="true" className="size-4 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]"><span className="sr-only">Bisa oleh </span>{r.to}</span></span>
            </div>
          </li>
        ))}
      </RowList>
      <div className="flex min-w-0 flex-wrap items-end justify-end gap-3">
        {staff && people.length > 0 && (
          <div className="grid min-w-0 flex-[1_1_16rem] gap-1.5 @t2/page:max-w-sm">
            <label htmlFor={id} className="text-sm font-medium">Digantikan oleh</label>
            <FormSelect id={id} value={chosen} onValueChange={setWho} options={[{ value: "", label: "Siapa saja yang kosong" }, ...people.map((p) => ({ value: p.id, label: `${p.name} (bisa ${can(p.id)} dari ${on.length})` }))]} />
          </div>
        )}
        <Button type="submit" aria-disabled={pending}>{pending ? "Menyimpan…" : `${staff ? "Ganti Petugas" : `Pindah ${word}`} (${on.length})`}</Button>
      </div>
      <FormNotice answer={s.error ? s : {}} />
    </form>
  );
}

export type Time = { at: string; staff: string; label: string; long: string; who: string };
/** The nearest other times; the one the patient takes is pressed, then confirmed. */
export function OfferTimes({ ctx, id, name, from, dp, shown, times }: { ctx: RenderedContext; id: string; name: string; from: string; dp: string; shown: DepositResult; times: Time[] }) {
  const [t, setT] = useState<Time | null>(null);
  const { s, pending, n, act, onSubmit } = useWork(moveAction, () => setT(null));
  return (
    <>
      <div role="group" aria-label={`Jam lain untuk ${name}`} className="flex min-w-0 flex-wrap gap-2">
        {times.map((x) => <Button key={x.at} type="button" variant="outline" size="sm" className="tabular" title={x.who} onClick={() => setT(x)}>{x.label}<span className="sr-only">{` dengan ${x.who}, untuk ${name}`}</span></Button>)}
      </div>
      <AlertDialog open={t !== null} onOpenChange={(o) => { if (!o) setT(null); }}>
        <AlertDialogContent>
          {t && (
            <form action={act} onSubmit={onSubmit} aria-label={`Pindahkan ${name}`} className="grid min-w-0 gap-4">
              <ContextFields ctx={ctx} /><Key key={n} /><Hidden of={{ id, petugas: t.staff, mulai: t.at, shown, nama: name, kapan: t.long }} />
              <AlertDialogHeader>
                <AlertDialogTitle>{`Pindahkan janji ${name}?`}</AlertDialogTitle>
                <AlertDialogDescription>{`Dari ${from} ke ${t.long}, dengan ${t.who}. ${dp} Tekan setelah pasien setuju.`}</AlertDialogDescription>
              </AlertDialogHeader>
              <FormNotice answer={s.error ? s : {}} />
              <AlertDialogFooter>
                <AlertDialogCancel>Kembali</AlertDialogCancel>
                <Button type="submit" aria-disabled={pending}>{pending ? "Menyimpan…" : "Ya, Pindahkan"}</Button>
              </AlertDialogFooter>
            </form>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** One press without a question: the call about the change (Setuju, Tidak Diangkat). */
export function NoteButton({ ctx, id, name, seen, agreed = false }: { ctx: RenderedContext; id: string; name: string; seen: number; agreed?: boolean }) {
  const { s, pending, n, act, onSubmit } = useWork(noteAction);
  const label = agreed ? "Setuju" : "Tidak Diangkat";
  return (
    <form action={act} onSubmit={onSubmit} aria-label={`${label} ${name}`} className="grid min-w-0 justify-items-end gap-1">
      <ContextFields ctx={ctx} /><Key key={n} /><Hidden of={{ id, seen: String(seen), nama: name, hasil: agreed ? "agreed" : "unanswered" }} />
      <Button type="submit" variant={agreed ? "secondary" : "outline"} size="sm" aria-disabled={pending}>{label}<span className="sr-only">{` ${name}`}</span></Button>
      <FormNotice answer={s.error ? s : {}} />
    </form>
  );
}
/** The person who was booked first is back: the appointment returns to them. */
export function HandBack({ ctx, branch, today, id, name, staff, staffName }: { ctx: RenderedContext; branch: string; today: string; id: string; name: string; staff: string; staffName: string }) {
  const { s, pending, n, act, onSubmit } = useWork(takeOverAction);
  return (
    <form action={act} onSubmit={onSubmit} aria-label={`Kembalikan ${name}`} className="grid min-w-0 justify-items-end gap-1">
      <ContextFields ctx={ctx} /><Key key={n} /><Hidden of={{ id, cabang: branch, hari_ini: today, petugas: staff }} />
      <Button type="submit" variant="outline" size="sm" aria-disabled={pending}>{`Kembalikan ke ${staffName}`}<span className="sr-only">{`: ${name}`}</span></Button>
      <FormNotice answer={s.error ? s : {}} />
    </form>
  );
}
/** Sudah Bisa Lagi: the places open from this moment. */
export function EndOutage({ ctx, branch, id, name }: { ctx: RenderedContext; branch: string; id: string; name: string }) {
  const { s, pending, n, act, onSubmit } = useWork(endOutageAction);
  return (
    <form action={act} onSubmit={onSubmit} aria-label={`Sudah bisa lagi ${name}`} className="grid min-w-0 justify-items-end gap-1">
      <ContextFields ctx={ctx} /><Key key={n} /><Hidden of={{ id, cabang: branch, nama: name }} />
      <Button type="submit" variant="outline" size="sm" aria-disabled={pending}>Sudah Bisa Lagi<span className="sr-only">{` ${name}`}</span></Button>
      <FormNotice answer={s.error ? s : {}} />
    </form>
  );
}
