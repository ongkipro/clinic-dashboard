"use client";
// The forms of one follow-up call. No answer is chosen beforehand; a danger sign shows at once what to do, before anything is saved.
import { useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../components/templates/form-page";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { Key } from "../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { QUESTIONS } from "../../../../modules/treatment/call-questions";
import type { PaperState } from "../../pelimpahan/run";
import { CHOICE, DOT } from "../choice";
import { Emergency } from "../triage";
import { useTyped } from "../typed";
import { answerAction, decideAction, missedAction, sentAction } from "./actions";

export function AnswerForm({ ctx, id, missed }: { ctx: RenderedContext; id: string; missed: React.ReactNode }) {
  const { s, act, typed } = useTyped<PaperState>(answerAction);
  const [danger, setDanger] = useState<Record<string, boolean>>({});
  // beside the question the caller is at: the last danger sign answered "ya", not the top of a long form
  const at = QUESTIONS.filter((q) => danger[q.code]).at(-1)?.code;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <form action={act} aria-label="Catat jawaban pasien" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="call" value={id} />
        <FormSection title="Tanyakan satu per satu" description="Setiap jawaban ya diteruskan ke dokter sebagai keluhan." stacked>
          {QUESTIONS.map((q) => (
            <fieldset key={q.code} className="m-0 grid min-w-0 gap-2 border-0 p-0">
              <legend className="mb-2 p-0 text-sm font-medium [overflow-wrap:anywhere]">{`${q.label}?`}</legend>
              <div className="grid min-w-0 grid-cols-2 gap-2">
                {(["tidak", "ya"] as const).map((v) => (
                  <label key={v} className={CHOICE}>
                    <input type="radio" name={`q_${q.code}`} value={v} required defaultChecked={typed(`q_${q.code}`) === v} className={DOT}
                      onChange={() => q.triage === "merah" && setDanger((d) => ({ ...d, [q.code]: v === "ya" }))} />
                    <span>{v === "ya" ? "Ya" : "Tidak"}</span>
                  </label>
                ))}
              </div>
              {at === q.code && <Emergency />}
            </fieldset>
          ))}
          <Field label="Catatan (opsional)" help="Hanya tim klinis yang membaca catatan ini.">{(c) => <textarea {...c} name="note" minLength={3} maxLength={500} rows={2} defaultValue={typed("note")} placeholder="Contoh: Kemerahan sejak tadi pagi" className={FIELD_TEXTAREA} />}</Field>
        </FormSection>
        <FormNotice answer={s} />
        <FormFoot><SubmitButton pendingLabel="Menyimpan…">Simpan Jawaban</SubmitButton></FormFoot>
      </form>
      {missed}
    </div>
  );
}

type Act = (p: PaperState, f: FormData) => Promise<PaperState>;
function One({ ctx, id, action, label, name, children }: { ctx: RenderedContext; id: string; action: Act; label: string; name: string; children?: React.ReactNode }) {
  const { s, act } = useTyped<PaperState>(action);
  return (
    <form action={act} aria-label={name} className="grid min-w-0 justify-items-start gap-2">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="call" value={id} />
      {children}
      <SubmitButton variant="outline">{label}</SubmitButton>
      <FormNotice answer={s} />
    </form>
  );
}
export const SentForm = ({ ctx, id }: { ctx: RenderedContext; id: string }) => <One ctx={ctx} id={id} action={sentAction} label="Tandai Sudah Dikirim" name="Tandai pesan sudah dikirim" />;
export function MissedForm({ ctx, id, n }: { ctx: RenderedContext; id: string; n: number }) {
  return (
    <FormSection title="Pasien tidak mengangkat" stacked>
      <One ctx={ctx} id={id} action={missedAction} label="Tidak Terhubung" name="Catat tidak terhubung">
        <input type="hidden" name="seen" value={n} />
        <p className="m-0 text-sm text-muted-foreground">{n === 0 ? "Belum pernah dicatat tidak terhubung. Coba lagi nanti hari ini." : `Sudah ${n} kali tidak terhubung.`}</p>
      </One>
    </FormSection>
  );
}

export function DecideForm({ ctx, id, today, last }: { ctx: RenderedContext; id: string; today: string; last: string }) {
  const { s, act, typed } = useTyped<PaperState>(decideAction);
  const [what, setWhat] = useState("");
  return (
    <form action={act} aria-label="Keputusan dokter" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="call" value={id} />
      <FormSection title="Keputusan dokter" description="Pasien tidak terhubung setelah dua kali ditelepon." stacked foot={<FormFoot><SubmitButton>Simpan Keputusan</SubmitButton></FormFoot>}>
        <Field label="Keputusan">{(c) => (
          <FormSelect {...c} name="decision" required defaultValue={typed("decision")} onValueChange={setWhat}>
            <option value="" disabled>Pilih keputusan</option>
            <option value="call_again">Telepon lagi</option>
            <option value="stopped">Tidak perlu ditelepon lagi</option>
          </FormSelect>
        )}</Field>
        {what === "call_again" && <Field label="Telepon lagi pada">{(c) => <FormDatePicker {...c} name="on" required min={today} max={last} defaultValue={typed("on")} />}</Field>}
        <Field label={what === "stopped" ? "Alasan" : "Catatan (opsional)"}>{(c) => <textarea {...c} name="note" required={what === "stopped"} minLength={3} maxLength={500} rows={2} defaultValue={typed("note")} placeholder="Contoh: Pasien sudah datang kontrol" className={FIELD_TEXTAREA} />}</Field>
        <FormNotice answer={s} />
      </FormSection>
    </form>
  );
}
