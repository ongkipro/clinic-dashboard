"use client";
// Keluhan forms (UX-28; T-057). Every write form posts its rendered context (HYG-009 B2-1) and an idempotency key that a new answer (n)
// replaces; what was typed survives a refusal (typed.ts). Forms stay mounted after success so the result shows.
import { UserCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../components/templates/form-page";
import { Button } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { Field } from "../../../components/ui/field";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { SubmitButton } from "../../../components/ui/submit-button";
import { Key } from "../../../components/ui/form-key";
import type { RenderedContext } from "../../../modules/org/context/context";
import { type ComplaintFormState, flagAction, noteAction, reopenAction, resolveAction, takeAction, triageAction } from "./actions";
import { CHOICE, CHOICES, DOT } from "./choice";
import { addDays, CATEGORY_LABEL, CHANNEL_LABEL, KLINIS_OUTCOMES, LAYANAN_OUTCOMES, LEVELS, OUTCOME_LABEL, TRIAGE, type TriageTargets } from "./labels";
import { Emergency, TriageChoices } from "./triage";
import { useTyped } from "./typed";

// Action buttons keep their content width on desktop and fill the row on phones.
const fit = "w-auto justify-self-start max-md:w-full";
const block = "grid min-w-0 content-start gap-3";

export type FlagVisit = { visit_id: string; patient_id: string; patient_name: string; patient_mrn: string; time: string };
export function FlagForm({ ctx, visits, preset, kinds, pharmacist, branch, targets }: {
  ctx: RenderedContext; visits: FlagVisit[]; preset: string | null; kinds: ("klinis" | "layanan")[]; pharmacist: boolean; branch: string | null; targets: TriageTargets;
}) {
  const { s, act, typed } = useTyped<ComplaintFormState>(flagAction);
  const [kind, setKind] = useState(kinds[0]);
  const pre = visits.find((v) => v.visit_id === preset);
  return (
    <form action={act} aria-label="Laporkan keluhan" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      {branch && <input type="hidden" name="branch" value={branch} />}
      {pharmacist && kind === "klinis" && <input type="hidden" name="source" value="pharmacist" />}
      {kinds.length === 1 && <input type="hidden" name="kind" value={kind} />}
      <FormSection title="Keluhan pasien" description="Laporan diteruskan ke tim yang menangani.">
        <Field label="Pasien">{(c) => (
          <FormCombobox {...c} name="target" required defaultValue={typed("target", pre ? `${pre.patient_id}:${pre.visit_id}` : "")} searchPlaceholder="Cari pasien…">
            <option value="" disabled>Pilih pasien kunjungan hari ini</option>
            {visits.map((v) => <option key={v.visit_id} value={`${v.patient_id}:${v.visit_id}`}>{`${v.patient_name} · ${v.patient_mrn} · datang ${v.time}`}</option>)}
          </FormCombobox>
        )}</Field>
        {kinds.length > 1 && (
          <FormRow label="Jenis keluhan">
            <fieldset className={CHOICES}>
              <legend className="sr-only">Jenis keluhan</legend>
              {kinds.map((k) => (
                <label key={k} className={CHOICE}>
                  <input type="radio" name="kind" value={k} defaultChecked={kind === k} onChange={() => setKind(k)} className={DOT} />
                  <span className="min-w-0">{k === "klinis" ? "Klinis: reaksi, efek samping, dugaan komplikasi" : "Layanan: waktu tunggu, tagihan, sikap staf"}</span>
                </label>
              ))}
            </fieldset>
          </FormRow>
        )}
        {kind === "klinis" ? (
          <TriageChoices first={typed("triage")} targets={targets} />
        ) : (
          <Field label="Kategori">{(c) => (
            <FormSelect {...c} name="category" required defaultValue={typed("category")}>
              <option value="" disabled>Pilih kategori</option>
              {Object.entries(CATEGORY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          )}</Field>
        )}
        <Field label="Ringkasan keluhan" help={kind === "klinis" ? "Tulis apa yang dirasakan pasien dan sejak kapan. Hanya tim klinis yang membaca isi ini." : "Tulis apa yang dikeluhkan pasien. Isi ini dibaca manajer, Penanggung Jawab Klinik, dan Owner."}>{(c) => (
          <textarea {...c} name="summary" required minLength={3} maxLength={1000} defaultValue={typed("summary")} placeholder={kind === "klinis" ? "Contoh: Kemerahan di pipi sejak 2 hari" : "Contoh: Menunggu 90 menit tanpa kabar"} className={FIELD_TEXTAREA} />
        )}</Field>
      </FormSection>
      <FormNotice answer={s} />
      <FormFoot>
        {s.taskId && <Button asChild variant="outline"><Link href={`/keluhan/${s.taskId}`}>Lihat status keluhan</Link></Button>}
        <Button asChild variant="outline"><Link href="/keluhan">Batal</Link></Button>
        <SubmitButton pendingLabel="Mengirim…">Laporkan Keluhan</SubmitButton>
      </FormFoot>
    </form>
  );
}

const Hidden = ({ ctx, task, n }: { ctx: RenderedContext; task: string; n?: number }) => (
  <><ContextFields ctx={ctx} /><Key key={n ?? 0} /><input type="hidden" name="task" value={task} /></>
);

// The page's main action while nobody handles the complaint; it stands in the page header.
export function TakeForm({ ctx, task, open }: { ctx: RenderedContext; task: string; open: boolean }) {
  const { s, act } = useTyped<ComplaintFormState>(takeAction);
  if (!open) return s.ok ? <FormNotice answer={s} /> : null;
  return (
    <form action={act} aria-label="Tangani keluhan" className="grid min-w-0 gap-2">
      <Hidden ctx={ctx} task={task} n={s.n} />
      <FormNotice answer={s} />
      <SubmitButton><UserCheck aria-hidden="true" />Tangani</SubmitButton>
    </form>
  );
}

// Everyone who may report raises the level; a doctor also lowers it, with a note (rulebook 114).
/** `folded`: behind its own line, where the note and the finish are the usual work. */
export function TriageForm({ ctx, task, current, doctor, folded = false }: { folded?: boolean; ctx: RenderedContext; task: string; current: (typeof LEVELS)[number]; doctor: boolean }) {
  const { s, act, typed } = useTyped<ComplaintFormState>(triageAction);
  const at = LEVELS.indexOf(current);
  const choices = LEVELS.filter((_, i) => (doctor ? i !== at : i > at));
  const [picked, setPicked] = useState("");
  if (choices.length === 0) return s.ok ? <FormNotice answer={s} /> : null;
  const lower = LEVELS.indexOf(picked as "hijau") < at && picked !== "";
  const form = (
    <form action={act} aria-label="Ubah triase" className={block} key={current}>
      <Hidden ctx={ctx} task={task} n={s.n} /><input type="hidden" name="seen" value={current} />
      <Field label={doctor ? "Ubah triase" : "Naikkan triase"} help={doctor ? "Target waktu dihitung ulang dari waktu laporan." : "Bila keadaan pasien memburuk. Hanya dokter yang menurunkan triase."}>{(c) => (
        <FormSelect {...c} name="triage" required defaultValue={typed("triage")} onValueChange={setPicked}>
          <option value="" disabled>Pilih triase</option>
          {[...choices].reverse().map((k) => <option key={k} value={k}>{TRIAGE[k].label}</option>)}
        </FormSelect>
      )}</Field>
      <Field label={lower ? "Alasan menurunkan triase" : "Catatan (opsional)"}>{(c) => <input {...c} name="note" required={lower} minLength={3} maxLength={1000} defaultValue={typed("note")} placeholder={lower ? "Contoh: Sudah diperiksa, bengkak berkurang" : "Contoh: Nyeri bertambah sejak siang"} className={FIELD_INPUT} />}</Field>
      {picked === "merah" && <Emergency />}
      <FormNotice answer={s} />
      <SubmitButton variant="outline" className={fit}>{doctor ? "Ubah Triase" : "Naikkan Triase"}</SubmitButton>
    </form>
  );
  return folded ? <Disclosure summary={doctor ? "Ubah triase" : "Naikkan triase"}><div className="pt-2">{form}</div></Disclosure> : form;
}

export function NoteForm({ ctx, task }: { ctx: RenderedContext; task: string }) {
  const { s, act, typed } = useTyped<ComplaintFormState>(noteAction);
  return (
    <form action={act} aria-label="Tambah catatan" className={block}>
      <Hidden ctx={ctx} task={task} n={s.n} />
      <Field label="Catatan penanganan">{(c) => <textarea {...c} name="note" required minLength={3} maxLength={1000} defaultValue={typed("note")} placeholder="Tulis catatan penanganan" className={FIELD_TEXTAREA} />}</Field>
      <FormNotice answer={s} />
      <SubmitButton variant="outline" className={fit}>Simpan Catatan</SubmitButton>
    </form>
  );
}

// Stays mounted after resolving (done: only the notice) so the result shows; reopened, the form shows its refusals only, not that it
// was resolved before (ReopenForm the same way round). Tinted only when it is the view's next
// step (the task is being handled); while the complaint is new, Tangani is the one prominent action.
// VF-2: the patient's answer comes first. "Belum" keeps the complaint open and asks for the day to call again instead of an outcome; "tidak terhubung" is offered after
// two tries in a row (0494 decides). `said`: the answer already in the contact log.
export function ResolveForm({ ctx, task, kind, triage, done, prominent, today, tries, said }: {
  ctx: RenderedContext; task: string; kind: "klinis" | "layanan"; triage: string | null; done: boolean; prominent: boolean; today: string; tries: number; said: "ya" | "";
}) {
  const { s, act, typed } = useTyped<ComplaintFormState>(resolveAction);
  const [better, setBetter] = useState<string>(said);
  if (done) return s.ok ? <FormNotice answer={s} /> : null;
  const outcomes = kind === "klinis" ? KLINIS_OUTCOMES : LAYANAN_OUTCOMES;
  const open = better === "belum";
  return (
    <form action={act} aria-label="Selesaikan keluhan" className={block}>
      <Hidden ctx={ctx} task={task} n={s.n} />{triage && <input type="hidden" name="seen" value={triage} />}
      <fieldset className={CHOICES}>
        <legend className="mb-2 p-0 text-sm font-medium">{kind === "klinis" ? "Sudah membaik menurut pasien?" : "Sudah selesai menurut pasien?"}</legend>
        {([["ya", kind === "klinis" ? "Sudah membaik" : "Sudah selesai"], ["belum", "Belum"], ["tidak_terhubung", "Pasien tidak bisa dihubungi"]] as const).map(([v, label]) => (
          <label key={v} className={CHOICE}>
            <input type="radio" name="better" value={v} required defaultChecked={better === v} disabled={v === "tidak_terhubung" && tries < 2} onChange={() => setBetter(v)} className={DOT} />
            <span className="grid min-w-0 gap-0.5"><span>{label}</span>
              {v === "tidak_terhubung" && tries < 2 && <span className="text-xs text-muted-foreground">Setelah dua kali dicatat tidak terhubung.</span>}</span>
          </label>
        ))}
      </fieldset>
      {(better === "ya" || open) && <Field label="Ditanyakan lewat">{(c) => (
        <FormSelect {...c} name="channel" required defaultValue={typed("channel", "telepon")}>
          {Object.entries(CHANNEL_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </FormSelect>
      )}</Field>}
      {open ? <Field label="Hubungi lagi pada">{(c) => <FormDatePicker {...c} name="next_on" required min={today} max={addDays(today, 60)} defaultValue={typed("next_on", addDays(today, 1))} />}</Field> : (
        <Field label="Hasil penanganan">{(c) => (
          <FormSelect {...c} name="outcome" required defaultValue={typed("outcome")}>
            <option value="" disabled>Pilih hasil</option>
            {outcomes.map((o) => <option key={o} value={o}>{OUTCOME_LABEL[o]}</option>)}
          </FormSelect>
        )}</Field>
      )}
      <Field label={open ? "Yang masih dirasakan pasien" : "Catatan penyelesaian"}>{(c) => <textarea {...c} name="note" required minLength={3} maxLength={open ? 500 : 1000} defaultValue={typed("note")} placeholder={open ? "Contoh: Masih merah, tidak lagi perih" : "Tulis catatan penyelesaian keluhan"} className={FIELD_TEXTAREA} />}</Field>
      <FormNotice answer={s} />
      <SubmitButton variant={prominent ? "default" : "outline"} className={fit}>{open ? "Simpan, Tetap Terbuka" : "Selesaikan"}</SubmitButton>
    </form>
  );
}

export function ReopenForm({ ctx, task, open }: { ctx: RenderedContext; task: string; open: boolean }) {
  const { s, act, typed } = useTyped<ComplaintFormState>(reopenAction);
  if (!open) return s.ok ? <FormNotice answer={s} /> : null;
  return (
    <Disclosure summary="Buka Kembali">
      <form action={act} aria-label="Buka kembali keluhan" className={`${block} pt-2`}>
        <Hidden ctx={ctx} task={task} n={s.n} />
        <Field label="Alasan membuka kembali">{(c) => <input {...c} name="note" required minLength={3} maxLength={1000} defaultValue={typed("note")} placeholder="Tulis alasan membuka kembali keluhan" className={FIELD_INPUT} />}</Field>
        {s.error && <FormNotice answer={s} />}
        <SubmitButton variant="outline" className={fit}>Buka Kembali</SubmitButton>
      </form>
    </Disclosure>
  );
}
