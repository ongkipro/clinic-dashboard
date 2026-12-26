"use client";
// The clock of a running treatment (CF-10): time left to the minutes a person set, in words and colour, one sound and one spoken line when it is over while the page is
// open. Reaching the end changes nothing in the record.
import { useActionState, useEffect, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { useAnnounce } from "../../../components/ui/announcer";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSelect } from "../../../components/ui/form-select";
import { useOpenFocus } from "../../../components/ui/open-focus";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { useSaid } from "../keluhan/typed";
import { PaperSheet } from "../pelimpahan/forms";
import type { PaperState } from "../pelimpahan/run";
import { CLINICAL_CONTROL, clock, lateBy } from "./labels";
import { helperAction, targetAction, waitAction } from "./room-time-actions";

/** Two short tones. A browser that has not been touched yet plays nothing; colour and words stay. */
function ring() {
  try {
    const a = new AudioContext();
    for (const at of [0, 0.35]) {
      const [o, g] = [a.createOscillator(), a.createGain()];
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.2, a.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + at + 0.3);
      o.connect(g).connect(a.destination);
      o.start(a.currentTime + at);
      o.stop(a.currentTime + at + 0.3);
    }
    setTimeout(() => void a.close(), 1_500);
  } catch { /* no sound on this device */ }
}

export function TimeLeft({ stageStartedAt, pausedAt, minutes, serverNow, name, small = false }: { stageStartedAt: string; pausedAt: string | null; minutes: number; serverNow: string; name: string; small?: boolean }) {
  const say = useAnnounce();
  const [offset] = useState(() => new Date(serverNow).getTime() - Date.now());
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    if (pausedAt) return;
    const t = setInterval(() => setNow(Date.now() + offset), 1_000);
    return () => clearInterval(t);
  }, [pausedAt, offset]);
  const left = Math.ceil((new Date(stageStartedAt).getTime() + minutes * 60_000 - (pausedAt ? new Date(pausedAt).getTime() : now)) / 1_000);
  const over = left <= 0;
  const was = useRef(over);
  useEffect(() => {
    if (over && !was.current) { ring(); say(`Waktu ${minutes} menit sudah cukup, ${name}.`); }
    was.current = over;
  }, [over, minutes, name, say]);
  return (
    <span role="timer" className={`${small ? "text-sm font-semibold" : left <= -3_600 ? "text-base font-semibold" : "text-2xl font-bold leading-8"} tabular-nums [overflow-wrap:anywhere] ${over ? "text-destructive" : left <= 300 ? "text-warning" : ""}`}>
      {over ? lateBy(-left, minutes) : `Sisa ${clock(left)}`}{pausedAt ? " (dijeda)" : ""}
    </span>
  );
}

const MINUTES = [20, 30, 45, 60];
/** `usual`: the minutes this clinic used last for the same service; without it the field starts empty. */
export function TargetForm({ ctx, execution, minutes, usual, name }: { ctx: RenderedContext; execution: string; minutes: number | null; usual: number | null; name: string }) {
  const [s, act] = useActionState<PaperState, FormData>(useSaid(targetAction), {});
  const [typed, setTyped] = useState(String(minutes ?? usual ?? ""));
  const [open, setOpen] = useState(false);
  const { form: formRef, opener: openerRef } = useOpenFocus(open);
  const word = minutes ? "Ubah Waktu" : "Pasang Waktu";
  if (!open) return <Button ref={openerRef} type="button" variant="outline" aria-label={`${word} ${name}`} onClick={() => setOpen(true)} className={CLINICAL_CONTROL}>{word}</Button>;
  return (
    <form ref={formRef} action={act} aria-label={`Waktu ${name}`} className="order-last grid min-w-0 basis-full gap-2 border-t border-border pt-4">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="execution" value={execution} />
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        <Field label="Berapa menit" className="w-32">{(c) => <FormInput {...c} name="minutes" lock="digits" maxLength={3} value={typed} onChange={(e) => setTyped(e.target.value)} className="min-h-[var(--target-clinical)]" />}</Field>
        <span role="group" aria-label="Pilihan menit" className="flex min-w-0 flex-wrap gap-2">
          {MINUTES.map((m) => <Button key={m} type="button" variant={typed === String(m) ? "secondary" : "outline"} aria-pressed={typed === String(m)} aria-label={`${m} menit`} className={CLINICAL_CONTROL} onClick={() => setTyped(String(m))}>{m}</Button>)}
        </span>
        <SubmitButton className={CLINICAL_CONTROL}>Simpan Waktu</SubmitButton>
        {minutes && <SubmitButton name="off" value="1" variant="ghost" className={CLINICAL_CONTROL}>Hapus Waktu</SubmitButton>}
        <Button type="button" variant="ghost" className={CLINICAL_CONTROL} onClick={() => setOpen(false)}>Tutup</Button>
      </div>
      {!minutes && usual && <p className="m-0 text-xs text-muted-foreground">{`Terakhir dipakai di klinik ini untuk layanan yang sama: ${usual} menit.`}</p>}
      <FormNotice answer={s} />
    </form>
  );
}
export function WaitForm({ ctx, execution, on, name, doctor }: { ctx: RenderedContext; execution: string; on: boolean; name: string; doctor: boolean }) {
  const [s, act] = useActionState<PaperState, FormData>(useSaid(waitAction), {});
  const label = on ? "Dokter Sudah Datang" : "Menunggu Dokter";
  return (
    <form action={act} aria-label={`${label}: ${name}`} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="execution" value={execution} /><input type="hidden" name="on" value={on ? "0" : "1"} />
      <SubmitButton variant="outline" className={CLINICAL_CONTROL}>{label}</SubmitButton>
      {!on && !doctor && <p className="m-0 text-xs text-muted-foreground">Dokter supervisi mendapat pemberitahuan.</p>}
      {s.error && <FormNotice answer={s} />}
    </form>
  );
}
export function HelperForm({ ctx, execution, name, people, now }: { ctx: RenderedContext; execution: string; name: string; people: { id: string; name: string }[]; now: string | null }) {
  const label = now ? "Ganti Asisten" : "Tambah Asisten";
  return (
    <PaperSheet ctx={ctx} action={helperAction} label={label} name={`${label} ${name}`} hidden={{ execution }} note="Boleh diubah selama tindakan berjalan. Yang tercatat saat selesai adalah yang terakhir, juga untuk komisi asisten.">
      {(typed) => (
        <Field label="Yang membantu tindakan">{(c) => (
          <FormSelect {...c} name="staff" required defaultValue={typed("staff")}>
            <option value="">Pilih staf</option>
            {now && <option value="none">Tidak ada asisten</option>}
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </FormSelect>
        )}</Field>
      )}
    </PaperSheet>
  );
}
