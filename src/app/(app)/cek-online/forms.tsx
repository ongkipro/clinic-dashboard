"use client";
// The call and the signed answer of Cek Kondisi Online (VF-4). What was typed survives a refusal (keluhan/typed.ts).
import { useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormFoot, FormSection } from "../../../components/templates/form-page";
import { Field } from "../../../components/ui/field";
import { FormDateTimePicker } from "../../../components/ui/form-time";
import { FormInput } from "../../../components/ui/form-input";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FormSelect } from "../../../components/ui/form-select";
import { SubmitButton } from "../../../components/ui/submit-button";
import { Textarea } from "../../../components/ui/textarea";
import { OUTCOME } from "../../../modules/clinical/online/words";
import type { RenderedContext } from "../../../modules/org/context/context";
import { TriageChoices } from "../keluhan/triage";
import { useTyped } from "../keluhan/typed";
import { PaperSheet } from "../pelimpahan/forms";
import type { PaperState } from "../pelimpahan/run";
import { TotpField } from "../pemeriksaan/forms";
import { answerCheckAction, checkCallAction } from "./actions";

export function CallForm({ ctx, id, name }: { ctx: RenderedContext; id: string; name: string }) {
  return (
    <PaperSheet ctx={ctx} action={checkCallAction} label="Catat Telepon" name={`Catat telepon ${name}`} note="Sesak, bengkak, atau penglihatan terganggu: minta pasien ke IGD terdekat sekarang, jangan menunggu dokter." hidden={{ check: id }}>{(typed) => <CallFields typed={typed} />}</PaperSheet>
  );
}
function CallFields({ typed }: { typed: (name: string, first?: string) => string }) {
  const [result, setResult] = useState(typed("result"));
  return (
    <>
      <FormSegmented aria-label="Hasil telepon" name="result" required allowEmpty value={result} onValueChange={setResult} options={[{ value: "terhubung", label: "Terhubung" }, { value: "tidak", label: "Tidak terhubung" }]} />
      <Field label={result === "tidak" ? "Catatan" : "Yang disepakati"} optional={result === "tidak"}>{(c) => (
        <Textarea {...c} name="note" rows={3} maxLength={500} minLength={3} required={result === "terhubung"} defaultValue={typed("note")} placeholder={result === "tidak" ? "Contoh: tidak diangkat dua kali" : "Contoh: diminta ke IGD, diantar suami"} />
      )}</Field>
    </>
  );
}

/** `seen`: how many answers stand above; a second one is an addition, the first stays as it was signed. */
export function AnswerForm({ ctx, id, seen, zone, complained }: { ctx: RenderedContext; id: string; seen: number; zone: string; complained: boolean }) {
  const { s, act, typed } = useTyped<PaperState>(answerCheckAction);
  const [outcome, setOutcome] = useState(typed("outcome"));
  const uid = useId();
  return (
    <form action={act} aria-label="Jawab cek kondisi" noValidate className="min-w-0">
      <FormSection title={seen ? "Tambah Jawaban" : "Jawaban Dokter"} description={seen ? "Jawaban sebelumnya tidak berubah. Tambahan ini tampil di bawahnya." : "Pasien membaca balasan ini di Halaman Pasien. Tidak ada kunjungan yang dibuat."} stacked
        foot={<FormFoot note="Setelah ditandatangani, jawaban tidak bisa diubah."><SubmitButton pendingLabel="Menandatangani…">Tanda Tangani Jawaban</SubmitButton></FormFoot>}>
        <ContextFields ctx={ctx} /><Key key={`k${s.n ?? 0}`} />
        <input type="hidden" name="check" value={id} /><input type="hidden" name="seen" value={seen} /><input type="hidden" name="zone" value={zone} />
        <Field label="Yang pasien lakukan">{(c) => (
          <FormSelect {...c} name="outcome" required value={outcome} onValueChange={setOutcome}>
            <option value="" disabled>Pilih jawaban</option>
            {Object.entries(OUTCOME).filter(([k]) => k !== "keluhan" || !complained).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </FormSelect>
        )}</Field>
        {outcome === "datang" && <p className="m-0 text-sm text-muted-foreground">Resepsionis langsung diminta membuat jadwalnya.</p>}
        {outcome === "keluhan" && <TriageChoices first={typed("triage")} targets={null} />}
        <Field label="Balasan untuk pasien">{(c) => <Textarea {...c} name="reply" rows={4} required minLength={10} maxLength={1500} defaultValue={typed("reply")} placeholder="Tulis dengan kata sehari-hari" />}</Field>
        <Field label="Rutinitas sekarang" optional={outcome !== "ubah"} help="Yang dipakai pagi dan malam, dan yang dihentikan. Ikut dibaca pasien.">{(c) => <Textarea {...c} name="routine" rows={3} required={outcome === "ubah"} minLength={3} maxLength={1500} defaultValue={typed("routine")} />}</Field>
        <Field label="Catatan untuk klinik" optional help="Tidak tampil untuk pasien.">{(c) => <Textarea {...c} name="note" rows={2} minLength={3} maxLength={1500} defaultValue={typed("note")} />}</Field>
        <Field label="Alamat pertemuan online" optional help="Bila perlu bicara langsung lewat video. Tempel tautan dari aplikasi yang dipakai klinik.">{(c) => <FormInput {...c} name="meeting_url" type="url" maxLength={500} pattern="https://.*" defaultValue={typed("meeting_url")} placeholder="Contoh: https://meet.google.com/abc-defg-hij" />}</Field>
        <Field label="Jam pertemuan" optional>{(c) => <FormDateTimePicker {...c} name="meeting_at" defaultValue={typed("meeting_at")} />}</Field>
        <TotpField id={uid} hint="6 angka dari aplikasi autentikator. Boleh kosong bila Anda memasukkannya dalam 5 menit terakhir." />
        <FormNotice answer={s} />
      </FormSection>
    </form>
  );
}
