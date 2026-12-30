"use client";
// The complaint form of Laporkan Keluhan (PLAN 22). No triage is preselected (owner decision 2026-12-23): the staff choose it.
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormColumns, FormFoot, FormGuide, FormRow, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { RefusalAlert } from "../../../../components/ui/refusal-alert";
import { SuccessNotice } from "../../../../components/ui/states";
import { Key } from "../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { ComplaintVisit } from "../../../../modules/clinical/complaints/complaints";
import { CHOICE, CHOICES, DOT } from "../choice";
import { CATEGORY_LABEL, roleLabel, type TriageTargets } from "../labels";
import { TriageChoices } from "../triage";
import { laporAction, type LaporState } from "./actions";

const DAY = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });
const dayOf = (d: string) => DAY.format(new Date(`${d}T00:00:00Z`));

// Who takes it from here (DEC-066), for the side of the form; before a kind is chosen both.
const after = (kind: string) => [
  kind !== "layanan" && `Keluhan klinis ditangani dokter, perawat, apoteker, atau ${roleLabel("facility_head")}.`,
  kind !== "klinis" && `Keluhan layanan ditangani ${roleLabel("manager")} atau ${roleLabel("facility_head")}.`,
  "Keluhan yang melewati batas waktu diteruskan lagi, jadi tidak tertinggal.",
  "Statusnya bisa dibuka setelah laporan terkirim.",
].filter((x) => x !== false);

export function LaporForm({ ctx, from, source, patient, branches, visits, here, kinds, targets, back }: {
  ctx: RenderedContext; from: string; source: string; patient: string; branches: { id: string; name: string }[]; visits: ComplaintVisit[]; here: string | null; kinds: ("klinis" | "layanan")[];
  targets: TriageTargets | null; back: { href: string; label: string };
}) {
  const [s, act, pending] = useActionState<LaporState, FormData>(laporAction, {});
  // the choice on screen; null follows the answer of the last send, so a form that is mounted again after a refusal keeps it
  const [picked, setPicked] = useState<string | null>(null);
  const [visit, setVisit] = useState(s.values?.visit ?? (visits.length === 0 ? "tidak-tahu" : ""));
  const of = visits.find((v) => v.visit_id === visit);
  const other = of && of.branch_id !== here ? of : null;
  const kind = kinds.length === 1 ? kinds[0] : picked ?? s.values?.kind ?? "";
  if (s.taskId) {
    return (
      <div className="grid min-w-0 gap-3">
        <SuccessNotice message="Keluhan dilaporkan dan diteruskan ke yang menangani." />
        <div className="flex min-w-0 flex-wrap gap-2">
          <Button asChild><Link href={`/keluhan/${s.taskId}`}>Lihat Status Keluhan</Link></Button>
          <Button asChild variant="outline"><Link href={back.href}>{`Kembali ke ${back.label}`}</Link></Button>
        </div>
      </div>
    );
  }
  return (
    <form action={act} key={s.n ?? 0} aria-label="Laporkan keluhan" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <ContextFields ctx={ctx} /><Key />
      <input type="hidden" name="from" value={from} />
      <input type="hidden" name="source" value={source} />
      <input type="hidden" name="patient" value={patient} />
      {kinds.length === 1 && <input type="hidden" name="kind" value={kinds[0]} />}
      <FormColumns side={<FormGuide title="Setelah laporan dikirim" items={after(kind)} />}>
      <FormSection title="Keluhan pasien">
        {from === "pasien" && (
          // Date, branch and doctor only: who takes the report may not know the treatment (rulebook 115).
          <Field label="Kunjungan yang dikeluhkan" help={visits.length === 0 ? "Pasien ini belum punya kunjungan yang tercatat." : other ? `Keluhan ditangani ${other.branch_name}. ${here ? "Cabang ini juga melihatnya." : ""}`.trim() : "Boleh dari cabang lain. Pilih tidak tahu bila pasien tidak ingat."}>{(c) => (
            <FormSelect {...c} name="visit" required value={visit} onValueChange={setVisit}>
              <option value="" disabled>Pilih kunjungan</option>
              {visits.map((v) => <option key={v.visit_id} value={v.visit_id}>{`${dayOf(v.on)} · ${v.branch_name}${v.doctor_name ? ` · ${v.doctor_name}` : ""}`}</option>)}
              <option value="tidak-tahu">Tidak tahu atau bukan dari kunjungan</option>
            </FormSelect>
          )}</Field>
        )}
        {branches.length > 0 && !other && (
          <Field label="Cabang yang menangani">{(c) => (
            <FormSelect {...c} name="branch" required defaultValue={s.values?.branch ?? (branches.length === 1 ? branches[0].id : "")}>
              <option value="" disabled>Pilih cabang</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </FormSelect>
          )}</Field>
        )}
        {kinds.length > 1 && (
          <FormRow label="Jenis keluhan">
            <fieldset className={CHOICES}>
              <legend className="sr-only">Jenis keluhan</legend>
              {kinds.map((k) => (
                <label key={k} className={CHOICE}>
                  <input type="radio" name="kind" value={k} required defaultChecked={s.values?.kind === k} onChange={() => setPicked(k)} className={DOT} />
                  <span className="min-w-0">{k === "klinis" ? "Klinis: reaksi, efek samping, dugaan komplikasi" : "Layanan: waktu tunggu, tagihan, sikap staf"}</span>
                </label>
              ))}
            </fieldset>
          </FormRow>
        )}
        {kind === "klinis" && (
          <TriageChoices first={s.values?.triage ?? ""} targets={targets} />
        )}
        {kind === "layanan" && (
          <Field label="Kategori">{(c) => (
            <FormSelect {...c} name="category" required defaultValue={s.values?.category ?? ""}>
              <option value="" disabled>Pilih kategori</option>
              {Object.entries(CATEGORY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          )}</Field>
        )}
        <Field label="Ringkasan keluhan" help={from === "pesan" ? "Tulis dengan kata Anda sendiri. Isi pesan pasien tidak ikut disalin." : "Tulis apa yang dikeluhkan pasien dan sejak kapan."}>{(c) => (
          <textarea {...c} name="summary" required minLength={3} maxLength={1000} defaultValue={s.values?.summary ?? ""} placeholder="Tulis keluhan pasien" className={FIELD_TEXTAREA} />
        )}</Field>
      </FormSection>
      </FormColumns>
      <RefusalAlert state={s} />
      <FormFoot>
        <Button asChild variant="outline"><Link href={back.href}>Batal</Link></Button>
        <Button type="submit" aria-disabled={pending}>{pending ? "Mengirim…" : "Laporkan Keluhan"}</Button>
      </FormFoot>
    </form>
  );
}
