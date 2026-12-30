"use client";
// Layanan, petugas, tanggal and hour, then Simpan Janji (PLAN 23). The hours are the list of Buat Janji in Jadwal (Slots): the same rules, the same
// choice of the person, and read by themselves as soon as the service is chosen.
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { FormFoot } from "../../../../../components/templates/form-page";
import { Field } from "../../../../../components/ui/field";
import { FormDatePicker } from "../../../../../components/ui/form-date";
import { FormCombobox, FormSelect } from "../../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../../components/ui/form-styles";
import { RefusalAlert } from "../../../../../components/ui/refusal-alert";
import { SubmitButton } from "../../../../../components/ui/submit-button";
import { Key } from "../../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import { Ahead, SameDay, useAhead } from "../../../jadwal/baru/ahead";
import { CallerForm } from "../../../jadwal/baru/caller-form";
import { Slots } from "../../../jadwal/janji-forms";
import { CHANNEL } from "../../../jadwal/labels";
import { leadBookAction, type LeadBookState } from "./actions";

// A lead who is not a patient yet: the four data of a caller, with the name and number the lead already gave; then the page goes on with that patient.
export function LeadCaller({ ctx, lead, branch, name, phone }: { ctx: RenderedContext; lead: string; branch: string; name: string; phone: string }) {
  const router = useRouter();
  return <CallerForm source={false} ctx={ctx} branch={branch} preset={{ name, phone }} full={`/pasien/baru?lead=${lead}`}
    onPick={(m) => router.replace(`/lead/${lead}/janji?${new URLSearchParams({ cabang: branch, pasien: m.id })}`)} />;
}

type Props = {
  ctx: RenderedContext; lead: string; patient: string; branch: string; tz: string; today: string; channel: string;
  services: { versionId: string; name: string }[]; wanted: string | null; performers: { id: string; name: string }[];
};

export function LeadBookForm(p: Props) {
  const [version, setVersion] = useState(p.wanted ?? "");
  const [staff, setStaff] = useState("");
  const [day, setDay] = useState(p.today);
  const [start, setStart] = useState("");
  const [hour, setHour] = useState("");
  const [s, act, pending] = useActionState<LeadBookState, FormData>(leadBookAction, {});
  const form = useId();
  const n = s.n ?? 0;
  const ahead = useAhead({ ctx: p.ctx, branch: p.branch, tz: p.tz, patient: p.patient, answers: n });
  const change = (set: (v: string) => void) => (v: string) => { set(v); setStart(""); };
  // Sent from onSubmit, so React does not reset the form: a refusal leaves what was filled in place.
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending || !start) return;
    const f = new FormData(e.currentTarget);
    startTransition(() => act(f));
  };
  return (
    <div className="grid min-w-0 gap-5">
      <Ahead state={ahead} />
      <div className="@container min-w-0">
        <div className="grid min-w-0 items-start gap-4 @[36rem]:grid-cols-2 @[36rem]:@max-[56rem]:[&>:first-child]:col-span-full @[56rem]:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1fr)]">
          <Field label="Layanan">{(c) => (
            <FormCombobox {...c} value={version} onChange={(e) => change(setVersion)(e.target.value)} placeholder="Pilih layanan" searchPlaceholder="Cari layanan…">
              <option value="" disabled>Pilih layanan</option>
              {p.services.map((x) => <option key={x.versionId} value={x.versionId}>{x.name}</option>)}
            </FormCombobox>
          )}</Field>
          <Field label="Petugas">{(c) => (
            <FormSelect {...c} value={staff} onChange={(e) => change(setStaff)(e.target.value)}>
              <option value="">Siapa saja yang tersedia</option>
              {p.performers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </FormSelect>
          )}</Field>
          <Field label="Tanggal">{(c) => <FormDatePicker validateWith={form} {...c} min={p.today} value={day} onChange={(e) => change(setDay)(e.target.value)} />}</Field>
        </div>
      </div>
      <SameDay state={ahead} date={day} />
      <Slots form={form} ctx={p.ctx} branch={p.branch} tz={p.tz} version={version} staff={staff} date={day} value={start} wanted={hour}
        onPick={(v, h) => { setStart(v); if (h) setHour(h); }} onDate={change(setDay)} answers={n} />
      <form id={form} action={act} onSubmit={onSubmit} aria-label="Simpan janji" className="grid min-w-0 gap-4 border-t border-border pt-4">
        <ContextFields ctx={p.ctx} /><Key key={n} />
        <input type="hidden" name="lead" value={p.lead} />
        <input type="hidden" name="patient" value={p.patient} />
        <input type="hidden" name="branch" value={p.branch} />
        <input type="hidden" name="version" value={version} />
        <div className="@container min-w-0">
          <div className="grid min-w-0 items-start gap-4 @[36rem]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <Field label="Janji dibuat lewat">{(c) => (
              <FormSelect {...c} name="channel" defaultValue={p.channel}>
                {Object.entries(CHANNEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </FormSelect>
            )}</Field>
            <Field label="Catatan" optional>{(c) => <input {...c} name="note" placeholder="Tulis catatan" maxLength={500} autoComplete="off" className={FIELD_INPUT} />}</Field>
          </div>
        </div>
        <RefusalAlert state={s} />
        <FormFoot noteId={`${form}-note`} note={start ? "Lead otomatis ditandai Booking." : version ? "Pilih jam lebih dulu." : "Pilih layanan dan jam lebih dulu."}>
          <SubmitButton aria-disabled={pending || !start} aria-describedby={start ? undefined : `${form}-note`}>Simpan Janji</SubmitButton>
        </FormFoot>
      </form>
    </div>
  );
}
