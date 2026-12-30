"use client";
// Ubah Jadwal and Batalkan when the patient comes for several services at once (FF-3): "Semua layanan" is the first choice, "Hanya ini" is the form of
// one appointment. What happens to the DP is said per service and posted with it (`each`); the database moves or cancels all of them or none.
import { useId, useState } from "react";
import Link from "next/link";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { DepositResult } from "../../../../modules/scheduling/appointments/appointments";
import { ConfirmSubmit } from "../../kasir/confirm";
import { cancelTogetherAction, moveTogetherAction } from "../actions";
import { useSend } from "../janji-forms";
import { FitSlots } from "./fit-slots";

type Effect = { shown: DepositResult; text: string };
export type Member = { id: string; service: string; when: string; versionId: string; performerId: string; move: Effect; cancel: Effect; clinic: Effect; price: { patient: string | null; clinic: string | null } };

// `children`: the form of this one appointment.
export function WholeOrOne({ what, n, children, whole, title = `Pasien datang untuk ${n} layanan`, labels = [`Semua (${n} layanan)`, "Hanya ini"], start = "semua" }: {
  what: string; n: number; children: React.ReactNode; whole: React.ReactNode; title?: string; labels?: [string, string]; start?: "semua" | "satu";
}) {
  const [all, setAll] = useState<string>(start);
  return (
    <div className="grid min-w-0 gap-4">
      <FormSection title={title} stacked>
        <FormSegmented value={all} onValueChange={setAll} aria-label={what} options={[{ value: "semua", label: labels[0] }, { value: "satu", label: labels[1] }]} />
      </FormSection>
      {all === "semua" ? whole : children}
    </div>
  );
}

function Effects({ rows }: { rows: { id: string; service: string; text: string; shown: DepositResult }[] }) {
  const same = rows.every((x) => x.shown === "none");
  return (
    <div data-slot="deposit-effect" className={`grid min-w-0 gap-1 rounded-lg border p-3 text-sm ${rows.some((x) => x.shown === "forfeited") ? "border-destructive/30 bg-danger-soft/55" : "border-border bg-muted/40"}`}>
      <span className="font-semibold">Yang terjadi pada DP</span>
      {same ? <span>Tidak ada DP yang ditahan.</span> : rows.map((x) => <span key={x.id} className="[overflow-wrap:anywhere]"><span className="font-medium">{`${x.service}: `}</span>{x.text}</span>)}
      {rows.map((x) => <input key={x.id} type="hidden" name="each" value={`${x.id}|${x.shown}`} />)}
    </div>
  );
}

// `times`: the part of the form in which the new day and hours are chosen; it posts `part` through the form it is given.
export function MoveWhole({ ctx, id, branch, tz, date, today, members, clinic, back, title = "Ubah Jadwal Semua Layanan", description = "Pilih tanggal dan jam mulai yang baru. Urutannya tetap.", ask = "semua layanan", times }: {
  ctx: RenderedContext; id: string; branch: string; tz: string; date: string; today: string; members: Member[]; clinic: boolean; back: string;
  title?: string; description?: string; ask?: string; times?: (x: { form: string; day: string; answers: number; error?: string }) => React.ReactNode;
}) {
  const [cause, setCause] = useState("pasien");
  const byClinic = clinic && cause === "klinik";
  const [day, setDay] = useState(date < today ? today : date);
  const { s, pending, n, act, onSubmit } = useSend(moveTogetherAction);
  const form = useId();
  const rows = members.map((m) => ({ id: m.id, service: m.service, ...(byClinic ? m.clinic : m.move) }));
  const prices = members.flatMap((m) => { const t = byClinic ? m.price.clinic : m.price.patient; return t ? [{ id: m.id, text: `${m.service}: ${t}` }] : []; });
  const lost = rows.some((x) => x.shown === "forfeited");
  return (
    <FormSection id="ubah" title={title} description={description}>
      <Field label="Tanggal baru">{(c) => <FormDatePicker validateWith={form} {...c} min={today} value={day} onChange={(x) => setDay(x.target.value)} />}</Field>
      <FormRow label="Jam baru">
        {times ? times({ form, day, answers: n, error: s.fields?.start }) : <FitSlots moving form={form} ctx={ctx} branch={branch} tz={tz} date={day} onDate={setDay} answers={n} error={s.fields?.start}
          wishes={members.map((m) => ({ id: m.id, name: m.service, versionId: m.versionId, staff: "", prefer: m.performerId }))} />}
      </FormRow>
      <form id={form} action={act} onSubmit={onSubmit} aria-label={title} className="grid min-w-0 gap-4">
        <ContextFields ctx={ctx} /><Key key={n} /><input type="hidden" name="id" value={id} /><input type="hidden" name="page" value="1" />
        {clinic && <FormRow label="Diubah karena">
          <FormSegmented name="cause" value={cause} onValueChange={setCause} aria-label="Diubah karena" options={[{ value: "pasien", label: "Permintaan pasien" }, { value: "klinik", label: "Kendala klinik" }]} />
        </FormRow>}
        {byClinic && <Field label="Alasan perubahan" error={s.fields?.reason}>{(c) => <input {...c} className={FIELD_INPUT} name="reason" required minLength={3} maxLength={500} placeholder="Contoh: dokter berhalangan" />}</Field>}
        {prices.map((x) => <p key={x.id} role="note" className="m-0 rounded-lg border border-border bg-muted/40 p-3 text-sm [overflow-wrap:anywhere]">{x.text}</p>)}
        <Effects rows={rows} />
        <FormNotice answer={s} />
        <FormFoot>
          <Button asChild variant="outline"><Link href={back} className="no-underline">Batal</Link></Button>
          {lost ? <ConfirmSubmit key={`q${n}`} label="Simpan Jadwal Baru" pending={pending} ask={`Ada DP yang hangus. Tetap ubah jadwal ${ask}?`} />
            : <Button type="submit" aria-disabled={pending}>{pending ? "Menyimpan…" : "Simpan Jadwal Baru"}</Button>}
        </FormFoot>
      </form>
    </FormSection>
  );
}

export function CancelWhole({ ctx, id, members, clinic, back }: { ctx: RenderedContext; id: string; members: Member[]; clinic: boolean; back: string }) {
  const [cause, setCause] = useState(clinic ? "" : "pasien");
  const byClinic = cause === "klinik" || cause === "dokter";
  const { s, pending, n, act, onSubmit } = useSend(cancelTogetherAction);
  const rows = members.map((m) => ({ id: m.id, service: m.service, ...(byClinic ? m.clinic : m.cancel) }));
  const lost = rows.some((x) => x.shown === "forfeited");
  return (
    <form action={act} onSubmit={onSubmit} aria-label="Batalkan semua layanan" className="grid min-w-0">
      <FormSection id="batal" title="Batalkan Semua Layanan" description={clinic ? undefined : "Pembatalan atas permintaan pasien. Bila klinik yang berhalangan, minta manajer cabang membatalkannya agar DP pasien tidak hangus."} foot={
        <FormFoot>
          <Button asChild variant="outline"><Link href={back} className="no-underline">Lihat Janji</Link></Button>
          <ConfirmSubmit key={`q${n}`} label={`Batalkan ${members.length} Layanan`} pending={pending}
            ask={(f) => (String(f.get("cause") ?? "") && String(f.get("reason") ?? "").trim().length >= 3 ? `${lost ? "Ada DP yang hangus. " : ""}Lanjut batalkan ${members.length} layanan ini?` : null)} />
        </FormFoot>
      }>
        <ContextFields ctx={ctx} /><Key key={n} /><input type="hidden" name="id" value={id} /><input type="hidden" name="page" value="1" />
        <ul className="m-0 grid min-w-0 list-none gap-1 p-0 text-sm">{members.map((m) => <li key={m.id} className="[overflow-wrap:anywhere]"><span className="font-semibold tabular-nums">{m.when}</span>{` ${m.service}`}</li>)}</ul>
        {clinic ? <FormRow label="Dibatalkan karena">
          <FormSegmented name="cause" value={cause} onValueChange={setCause} allowEmpty required aria-label="Dibatalkan karena"
            options={[{ value: "pasien", label: "Permintaan pasien" }, { value: "klinik", label: "Kendala klinik" }, { value: "dokter", label: "Keputusan dokter" }]} />
        </FormRow> : <input type="hidden" name="cause" value="pasien" />}
        <Field label="Alasan pembatalan" error={s.fields?.reason}>{(c) => <input {...c} className={FIELD_INPUT} name="reason" maxLength={500} placeholder="Contoh: pasien berhalangan" />}</Field>
        {cause && <Effects rows={rows} />}
        {byClinic && rows.some((x) => x.shown === "waiting") && <p className="m-0 text-sm">Tanyakan ke pasien: DP masuk saldo atau uang kembali, lalu catat di Kasir, DP Perlu Diputuskan.</p>}
        <FormNotice answer={s} />
      </FormSection>
    </form>
  );
}
