"use client";
// Layanan, tenaga, tanggal and slot, then Simpan Janji (PLAN 23). The slots come from the Jadwal action (the same rules as Buat Janji there); a
// slot carries its performer. A change of service, performer or date drops the shown slots, so an old slot is never sent.
import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { FormFoot } from "../../../../../components/templates/form-page";
import { Button } from "../../../../../components/ui/button";
import { Field } from "../../../../../components/ui/field";
import { FormDatePicker } from "../../../../../components/ui/form-date";
import { FormCombobox, FormSelect } from "../../../../../components/ui/form-select";
import { FIELD_HINT, FIELD_INPUT, FIELD_LABEL } from "../../../../../components/ui/form-styles";
import { RefusalAlert } from "../../../../../components/ui/refusal-alert";
import { SubmitButton } from "../../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import { type SlotState, slotsAction } from "../../../jadwal/actions";
import { CallerForm } from "../../../jadwal/baru/caller-form";
import { CHANNEL } from "../../../jadwal/labels";
import { leadBookAction, type LeadBookState } from "./actions";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
// A lead who is not a patient yet: the four data of a caller, with the name and number the lead already gave; then the page goes on with that patient.
export function LeadCaller({ ctx, lead, branch, name, phone }: { ctx: RenderedContext; lead: string; branch: string; name: string; phone: string }) {
  const router = useRouter();
  return <CallerForm ctx={ctx} branch={branch} preset={{ name, phone }} full={`/pasien/baru?lead=${lead}`}
    onPick={(m) => router.replace(`/lead/${lead}/janji?${new URLSearchParams({ cabang: branch, pasien: m.id })}`)} />;
}

type Props = {
  ctx: RenderedContext; lead: string; patient: string; branch: string; tz: string; today: string; channel: string;
  services: { versionId: string; name: string }[]; performers: { id: string; name: string }[];
};

export function LeadBookForm(p: Props) {
  const [version, setVersion] = useState("");
  const [staff, setStaff] = useState("");
  const [day, setDay] = useState(p.today);
  const [start, setStart] = useState("");
  const [asked, setAsked] = useState("");
  const [slots, find, finding] = useActionState<SlotState, FormData>(slotsAction, {});
  const [s, act, pending] = useActionState<LeadBookState, FormData>(leadBookAction, {});
  const want = `${version}|${staff}|${day}`;
  const shown = asked === want && !finding ? slots : null;
  const change = (set: (v: string) => void) => (v: string) => { set(v); setStart(""); };
  return (
    <div className="grid min-w-0 gap-5">
      <form action={(f) => { setAsked(want); setStart(""); find(f); }} aria-label="Cari slot" className="grid min-w-0 gap-4">
        <ContextFields ctx={p.ctx} />
        <input type="hidden" name="branch" value={p.branch} />
        <input type="hidden" name="version" value={version} />
        <input type="hidden" name="staff" value={staff} />
        <input type="hidden" name="date" value={day} />
        <input type="hidden" name="tz" value={p.tz} />
        <div className="@container min-w-0">
          <div className="grid min-w-0 items-start gap-4 @[36rem]:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1fr)]">
            <Field label="Layanan">{(c) => (
              <FormCombobox {...c} value={version} onChange={(e) => change(setVersion)(e.target.value)} searchPlaceholder="Cari layanan…">
                <option value="" disabled>Pilih layanan</option>
                {p.services.map((x) => <option key={x.versionId} value={x.versionId}>{x.name}</option>)}
              </FormCombobox>
            )}</Field>
            <Field label="Tenaga">{(c) => (
              <FormSelect {...c} value={staff} onChange={(e) => change(setStaff)(e.target.value)}>
                <option value="">Siapa saja</option>
                {p.performers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </FormSelect>
            )}</Field>
            <Field label="Tanggal">{(c) => <FormDatePicker {...c} value={day} onChange={(e) => change(setDay)(e.target.value)} />}</Field>
          </div>
        </div>
        <Button type="submit" variant="outline" className="justify-self-start" aria-disabled={finding || !version}><Search aria-hidden="true" />{finding ? "Mencari slot…" : "Lihat Slot"}</Button>
      </form>
      {shown && <RefusalAlert state={shown} />}
      {shown?.slots && shown.slots.length === 0 && (
        <div className="grid min-w-0 gap-2">
          <p role="status" className="m-0 text-sm">Tidak ada slot kosong pada tanggal ini.</p>
          {!!shown.next?.length && (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className={FIELD_HINT}>Tanggal terdekat yang masih kosong:</span>
              {shown.next.map((x) => <Button key={x.date} type="button" variant="outline" size="sm" onClick={() => change(setDay)(x.date)}>{x.label}</Button>)}
            </div>
          )}
        </div>
      )}
      {!!shown?.slots?.length && (
        <fieldset className="m-0 min-w-0 border-0 p-0">
          <legend className={`mb-1.5 ${FIELD_LABEL}`}>Slot tersedia</legend>
          <div className="flex min-w-0 flex-wrap gap-2">
            {shown.slots.map((x) => (
              <label key={x.value} className="inline-flex min-h-[var(--target)] items-center gap-2 rounded-lg border border-border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-tint-select">
                <input type="radio" name="slot" value={x.value} defaultChecked={start === x.value} onChange={() => setStart(x.value)} className="size-4 accent-primary" />
                <span>{x.label}{x.staff ? ` · ${x.staff}` : ""}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <form action={act} key={s.n ?? 0} aria-label="Simpan janji" className="grid min-w-0 gap-4 border-t border-border pt-4">
        <ContextFields ctx={p.ctx} /><Key />
        <input type="hidden" name="lead" value={p.lead} />
        <input type="hidden" name="patient" value={p.patient} />
        <input type="hidden" name="branch" value={p.branch} />
        <input type="hidden" name="version" value={version} />
        <input type="hidden" name="start" value={start} />
        <div className="@container min-w-0">
          <div className="grid min-w-0 items-start gap-4 @[36rem]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <Field label="Janji dibuat lewat">{(c) => (
              <FormSelect {...c} name="channel" defaultValue={s.values?.channel || p.channel}>
                {Object.entries(CHANNEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </FormSelect>
            )}</Field>
            <Field label="Catatan" optional>{(c) => <input {...c} name="note" placeholder="Tulis catatan" maxLength={500} defaultValue={s.values?.note ?? ""} autoComplete="off" className={FIELD_INPUT} />}</Field>
          </div>
        </div>
        <RefusalAlert state={s} />
        <FormFoot note={start ? "Lead otomatis ditandai Booking." : "Pilih layanan dan slot lebih dulu."}>
          <SubmitButton aria-disabled={pending}>Simpan Janji</SubmitButton>
        </FormFoot>
      </form>
    </div>
  );
}
