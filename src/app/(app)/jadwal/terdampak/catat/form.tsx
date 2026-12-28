"use client";
// The form of Catat Berhalangan and of a changed end (FF-2). The usual case is one field and one press: who, from now until the end of the day.
import Link from "next/link";
import { startTransition, useActionState, useState } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../../../components/templates/form-page";
import { Button } from "../../../../../components/ui/button";
import { Field } from "../../../../../components/ui/field";
import { FormDatePicker } from "../../../../../components/ui/form-date";
import { Key } from "../../../../../components/ui/form-key";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { FormSegmented } from "../../../../../components/ui/form-segmented";
import { FormSelect } from "../../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../../components/ui/form-styles";
import { FormTimePicker } from "../../../../../components/ui/form-time";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import { changeOutageAction, recordOutageAction, type WorkState } from "../actions";
import { LONGER } from "../model";

type Action = (prev: WorkState, f: FormData) => Promise<WorkState>;
function useSend(action: Action) {
  const [s, act, pending] = useActionState<WorkState, FormData>(action, {});
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const f = new FormData(e.currentTarget);
    startTransition(() => act(f));
  };
  return { s, pending, n: s.n ?? 0, act, onSubmit };
}

export function RecordForm({ ctx, branch, today, sebab, keeper, options, back }: {
  ctx: RenderedContext; branch: string; today: string; sebab: string; /** may record several days, as a leave */ keeper: boolean; options: { value: string; label: string; group: string }[]; back: string;
}) {
  const { s, pending, n, act, onSubmit } = useSend(recordOutageAction);
  const [who, setWho] = useState(sebab);
  const [start, setStart] = useState("sekarang");
  const [end, setEnd] = useState("");
  const staff = !who || who.startsWith("tenaga:");
  const ends = staff ? [{ value: "hari", label: "Akhir hari" }, { value: "jam", label: "Jam tertentu" }, ...(keeper ? [{ value: "lama", label: "Beberapa hari" }] : [])]
    : [{ value: "kabar", label: "Sampai dikabari lagi" }, { value: "jam", label: "Jam tertentu" }, { value: "tanggal", label: "Tanggal tertentu" }];
  const until = ends.some((x) => x.value === end) ? end : ends[0].value;
  const e = s.fields ?? {};
  return (
    <form action={act} onSubmit={onSubmit} aria-label="Catat berhalangan" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key key={n} /><input type="hidden" name="cabang" value={branch} /><input type="hidden" name="hari_ini" value={today} />
      <FormSection title="Siapa atau apa, dan sampai kapan">
        <Field label="Petugas, ruang, atau alat" error={e.sebab}>
          {(c) => <FormSelect {...c} name="sebab" required requiredMessage="Pilih petugas, ruang, atau alat." placeholder="Pilih salah satu" value={who} onValueChange={setWho} options={[{ value: "", label: "Pilih salah satu", disabled: true }, ...options]} />}
        </Field>
        <FormRow label="Mulai"><FormSegmented name="mulai" aria-label="Mulai" value={start} onValueChange={setStart} options={[{ value: "sekarang", label: "Sekarang" }, { value: "nanti", label: "Waktu lain" }]} /></FormRow>
        {start === "nanti" && <Field label="Tanggal mulai" error={e.mulai_tanggal}>{(c) => <FormDatePicker {...c} name="mulai_tanggal" min={today} defaultValue={today} />}</Field>}
        {start === "nanti" && until !== "lama" && <Field label="Jam mulai" error={e.mulai_jam}>{(c) => <FormTimePicker {...c} tzLabel="Waktu cabang" name="mulai_jam" />}</Field>}
        <FormRow label="Sampai" help={staff && !keeper ? "Lebih dari sehari dicatat manajer cabang." : undefined}><FormSegmented name="sampai" aria-label="Sampai" value={until} onValueChange={setEnd} options={ends} /></FormRow>
        {(until === "tanggal" || until === "lama") && <Field label="Tanggal selesai" help={until === "lama" ? "Hari terakhir tidak masuk." : undefined} error={e.sampai_tanggal}>{(c) => <FormDatePicker {...c} name="sampai_tanggal" min={today} />}</Field>}
        {(until === "jam" || until === "tanggal") && <Field label="Jam selesai" error={e.sampai_jam}>{(c) => <FormTimePicker {...c} tzLabel="Waktu cabang" name="sampai_jam" />}</Field>}
        {until === "lama" && <FormRow label="Jenis"><FormSegmented name="jenis" aria-label="Jenis" defaultValue="sick" options={[...LONGER]} /></FormRow>}
        {until === "lama"
          ? <Field label="Alasan" help="Singkat saja. Jangan tulis keterangan kesehatan." error={e.alasan}>{(c) => <input {...c} name="alasan" maxLength={200} placeholder="Contoh: tidak bisa masuk" className={FIELD_INPUT} autoComplete="off" />}</Field>
          : <Field label="Catatan" optional help="Jangan tulis keterangan kesehatan." error={e.catatan}>{(c) => <input {...c} name="catatan" maxLength={200} placeholder="Contoh: kembali besok pagi" className={FIELD_INPUT} autoComplete="off" />}</Field>}
      </FormSection>
      <FormNotice answer={s} />
      <FormFoot note="Aplikasi tidak mengabari pasien. Setelah disimpan, janji yang terkena tampil untuk diurus.">
        <Button asChild variant="outline"><Link href={back} className="no-underline">Batal</Link></Button>
        <Button type="submit" aria-disabled={pending}>{pending ? "Menyimpan…" : "Simpan Berhalangan"}</Button>
      </FormFoot>
    </form>
  );
}

export function ChangeForm({ ctx, branch, id, sebab, staff, day, today, until, back }: {
  ctx: RenderedContext; branch: string; id: string; sebab: string; staff: boolean; /** the day it began */ day: string; today: string; until: { date: string; time: string } | null; back: string;
}) {
  const { s, pending, n, act, onSubmit } = useSend(changeOutageAction);
  const midnight = until?.time === "00:00" || until?.time === "24:00";
  const [end, setEnd] = useState(staff ? (midnight ? "hari" : "jam") : until ? "tanggal" : "kabar");
  const e = s.fields ?? {};
  return (
    <form action={act} onSubmit={onSubmit} aria-label="Ubah waktu berhalangan" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key key={n} /><input type="hidden" name="cabang" value={branch} /><input type="hidden" name="id" value={id} /><input type="hidden" name="sebab" value={sebab} /><input type="hidden" name="hari" value={day} />
      <FormSection title="Sampai kapan">
        <FormRow label="Sampai"><FormSegmented name="sampai" aria-label="Sampai" value={end} onValueChange={setEnd} options={staff ? [{ value: "hari", label: "Akhir hari" }, { value: "jam", label: "Jam tertentu" }] : [{ value: "kabar", label: "Sampai dikabari lagi" }, { value: "tanggal", label: "Tanggal tertentu" }]} /></FormRow>
        {end === "tanggal" && <Field label="Tanggal selesai" error={e.sampai_tanggal}>{(c) => <FormDatePicker {...c} name="sampai_tanggal" min={today} defaultValue={until?.date ?? today} />}</Field>}
        {(end === "jam" || end === "tanggal") && <Field label="Jam selesai" error={e.sampai_jam}>{(c) => <FormTimePicker {...c} tzLabel="Waktu cabang" name="sampai_jam" defaultValue={midnight ? "" : until?.time ?? ""} />}</Field>}
      </FormSection>
      <FormNotice answer={s} />
      <FormFoot>
        <Button asChild variant="outline"><Link href={back} className="no-underline">Batal</Link></Button>
        <Button type="submit" aria-disabled={pending}>{pending ? "Menyimpan…" : "Simpan"}</Button>
      </FormFoot>
    </form>
  );
}
