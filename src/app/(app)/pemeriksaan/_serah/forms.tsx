"use client";
// The hand-over of an unsigned examination, its close as unfinished, and the doctor's safety questions (rules 110, 126; P20). Every form keeps what was
// typed after a refusal and says the outcome in place, also when the outcome takes the form away.
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Disclosure } from "../../../../components/ui/disclosure";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_LABEL, FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { useUnsaved, useUnsavedWhile } from "../../../../components/ui/unsaved";
import { Key } from "../../../../components/ui/form-key";
import type { SafetyAnswers, SafetyQuestion } from "../../../../modules/clinical/exam/exam";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../kasir/confirm";
import type { Answer } from "../action-context";
import { safetyFormId, soapFormId, TotpField } from "../forms";
import { ANSWERS, DOCTOR_HINT, DOCTOR_QUESTION } from "../safety";
import { answersAction, moveAction } from "./actions";

type Ids = { ctx: RenderedContext; visit: string; exam: string };
const hint = "m-0 text-sm text-muted-foreground";
const keepTyped = (e: React.FormEvent) => e.preventDefault(); // React resets a form after every answer
function Hidden({ ctx, visit, exam }: Ids) {
  return (<><ContextFields ctx={ctx} /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="exam" value={exam} /></>);
}

export type Move = "give" | "take" | "end";
const COPY: Record<Move, { title: string; about: string; reason: string }> = {
  give: { title: "Pindahkan ke dokter lain", reason: "Alasan dipindahkan",
    about: "Isi yang sudah tersimpan tetap atas nama dokter pertama dan terkunci. Dokter pengganti memeriksa pasien kembali dari lembar kosong." },
  take: { title: "Ambil alih pemeriksaan", reason: "Alasan diambil alih",
    about: "Hanya bila dokter pertama dan penanggung jawab klinik tidak bisa dihubungi. Keduanya langsung diberi tahu. Anda memeriksa pasien kembali dan menulis temuan sendiri." },
  end: { title: "Tutup sebagai tidak diselesaikan", reason: "Catatan penanggung jawab",
    about: "Untuk pasien yang sudah pulang, dan dokternya tidak bisa lagi menandatangani. Isinya tetap terbaca, tanpa tanda tangan, dan tidak bisa diubah lagi." },
};
// `move` null: nothing to do for this reader now; the last answer still shows. `doctors`: who may receive it.
export function MoveExam({ from, fromName, patient, move, doctors, ...ids }: Ids & { from: string; fromName: string; patient: string; move: Move | null; doctors: { id: string; name: string }[] }) {
  const [s, act, pending] = useActionState<Answer, FormData>(moveAction, {});
  const id = useId();
  const c = move && COPY[move];
  // What was typed but not saved is in no copy: said before the examination goes.
  const typing = useUnsaved(soapFormId(ids.exam)), answering = useUnsaved(safetyFormId(ids.exam));
  return (
    <div className="grid min-w-0 gap-2">
      {c && (
        <Disclosure summary={c.title}>
          <form key={`${move}${from}`} action={act} onReset={keepTyped} aria-label={c.title} className="grid min-w-0 gap-3 pb-2 pt-1">
            <Hidden {...ids} /><Key key={s.n ?? 0} /><input type="hidden" name="from" value={from} /><input type="hidden" name="move" value={move} />
            <p className={hint}>{c.about}</p>
            {move === "give" && (
              <div className="grid min-w-0 gap-1.5">
                <label htmlFor={`${id}-to`} className={FIELD_LABEL}>Dokter pengganti</label>
                <FormSelect id={`${id}-to`} name="to" required defaultValue="">
                  <option value="">Pilih dokter</option>
                  {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </FormSelect>
                <p className={hint}>Hanya dokter cabang ini dengan STR dan SIP yang masih berlaku.</p>
              </div>
            )}
            <div className="grid min-w-0 gap-1.5">
              <label htmlFor={`${id}-r`} className={FIELD_LABEL}>{c.reason}</label>
              <textarea id={`${id}-r`} name="reason" rows={2} required minLength={3} maxLength={move === "end" ? 1000 : 300} placeholder={move === "end" ? "Contoh: dokter sudah tidak bekerja di klinik" : "Contoh: dokter pertama dipanggil darurat"} className={FIELD_TEXTAREA} />
            </div>
            {move === "take" && (
              <div className="grid min-w-0 gap-1.5">
                <label htmlFor={`${id}-k`} className={FIELD_LABEL}>Usaha menghubungi dokter pertama</label>
                <input id={`${id}-k`} name="contact_note" required minLength={3} maxLength={300} placeholder="Contoh: ditelepon 2 kali, tidak diangkat" className={FIELD_INPUT} />
              </div>
            )}
            {move === "end" && <TotpField id={id} hint="6 angka dari aplikasi autentikator. Boleh kosong bila Anda memasukkannya dalam 5 menit terakhir." />}
            <ConfirmSubmit label={move === "give" ? "Pindahkan" : move === "take" ? "Ambil Alih" : "Tutup Pemeriksaan"} variant={move === "end" ? "destructive" : "default"} pending={pending}
              ask={(f) => {
                if (move === "end") return `Tutup pemeriksaan ${patient} oleh ${fromName} sebagai tidak diselesaikan? Ini tidak bisa dibatalkan.`;
                if (move === "take") return `Ambil alih pemeriksaan ${patient} dari ${fromName}?`;
                const to = doctors.find((d) => d.id === f.get("to"));
                return to ? `${typing || answering ? "Ada isian yang belum disimpan dan akan hilang. " : ""}Pindahkan pemeriksaan ${patient} dari ${fromName} ke ${to.name}?` : null;
              }} />
          </form>
        </Disclosure>
      )}
      <FormNotice answer={s} />
    </div>
  );
}

// The doctor's questions. Nothing blocks: an open question is counted before signing; only ticked and unsaved answers are waited for.
// `allergies`: the ones on record, said beside a "Tidak" that contradicts them.
export function SafetyForm({ questions, stored, allergies = [], today, ...ids }: Ids & { questions: SafetyQuestion[]; stored: SafetyAnswers; allergies?: string[]; today: string }) {
  const [s, act] = useActionState<Answer, FormData>(answersAction, {});
  const [a, setA] = useState<Partial<Record<SafetyQuestion, string>>>(() => Object.fromEntries(questions.map((q) => [q, stored[q]?.a ?? ""])));
  const id = useId();
  const [noted, setNoted] = useState(false);
  const [seen, setSeen] = useState(s.n ?? 0);
  const [base, setBase] = useState(stored); // what these fields were filled from: a refresh that brings another tab's answers must not count as seen
  if ((s.n ?? 0) !== seen) { setSeen(s.n ?? 0); if (s.ok) { setNoted(false); setBase(stored); } }
  // Compared with what is stored, so a question that a new plan item adds is open, not unsaved. Tanda Tangani waits: an answer that was ticked but not saved would be missing from the signed record.
  useUnsavedWhile(safetyFormId(ids.exam), noted || questions.some((q) => !!a[q] && a[q] !== stored[q]?.a), "Jawaban pertanyaan keselamatan belum disimpan. Tetap pindah halaman?");
  return (
    <form id={safetyFormId(ids.exam)} action={act} onReset={keepTyped} aria-label="Pertanyaan keselamatan" className="@container grid min-w-0 gap-4">
      <Hidden {...ids} /><Key key={s.n ?? 0} />
      <input type="hidden" name="shown" value={JSON.stringify(base)} />
      {questions.map((q) => (
        <div key={q} role="group" aria-labelledby={`${id}-${q}`} className="grid min-w-0 items-center gap-x-4 gap-y-1.5 border-t border-border pt-3 first-of-type:border-t-0 first-of-type:pt-0 @min-[36rem]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <span className="grid min-w-0 gap-0.5">
            <span id={`${id}-${q}`} className={FIELD_LABEL}>{DOCTOR_QUESTION[q]}</span>
            {DOCTOR_HINT[q] && <span className={hint}>{DOCTOR_HINT[q]}</span>}
          </span>
          <FormSegmented name={`a_${q}`} value={a[q] ?? ""} onValueChange={(v) => setA((x) => ({ ...x, [q]: v }))} options={ANSWERS} allowEmpty={!stored[q]} aria-labelledby={`${id}-${q}`} />
          {a[q] === "yes" && (
            <input name={`note_${q}`} maxLength={200} required={q === "allergy"} defaultValue={stored[q]?.note ?? ""} onChange={() => setNoted(true)} aria-label={`Keterangan: ${DOCTOR_QUESTION[q]}`}
              placeholder={q === "allergy" ? "Nama alerginya, contoh: penisilin" : "Keterangan (boleh kosong)"} className={`${FIELD_INPUT} @min-[36rem]:col-start-2`} />
          )}
          {q === "isotretinoin" && a[q] === "yes" && (
            <Field label="Terakhir minum" help="Boleh kosong. Isi hari ini bila masih diminum." className="@min-[36rem]:col-start-2">
              {(c) => <FormDatePicker {...c} name="last_isotretinoin" max={today} defaultValue={stored[q]?.last ?? ""} onValueChange={() => setNoted(true)} />}
            </Field>
          )}
          {q === "allergy" && a[q] === "no" && allergies.length > 0 && (
            <p className="m-0 text-sm font-medium [overflow-wrap:anywhere] @min-[36rem]:col-start-2">{`Alergi ${allergies.join(", ")} masih tercatat. Bila sudah tidak benar, hapus di kotak alergi di atas.`}</p>
          )}
        </div>
      ))}
      <FormNotice answer={s} />
      <SubmitButton variant="outline" className="justify-self-end max-md:w-full">Simpan Jawaban</SubmitButton>
    </form>
  );
}
