"use client";
// The forms around one complaint until the patient is content (VF-2): what it is about, the contact log, the photos. They stay mounted after an answer, as forms.tsx.
import { useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Disclosure } from "../../../components/ui/disclosure";
import { Field } from "../../../components/ui/field";
import { FileInput } from "../../../components/ui/file-input";
import { FormDatePicker } from "../../../components/ui/form-date";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormCombobox, FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { SubjectOption } from "../../../modules/clinical/complaints/followed";
import type { RenderedContext } from "../../../modules/org/context/context";
import { extension, preparePhoto } from "../pemeriksaan/_media/encode";
import { MessagePhoto } from "../pesan/photo";
import { type ComplaintFormState, contactAction, photoAction, photoRemoveAction, subjectAction } from "./actions";
import { addDays, CHANNEL_LABEL, dayName } from "./labels";
import { useTyped } from "./typed";

const fit = "w-auto justify-self-start max-md:w-full";
const block = "grid min-w-0 content-start gap-3";
type Base = { ctx: RenderedContext; task: string };
const Hidden = ({ ctx, task, n }: Base & { n?: number }) => <><ContextFields ctx={ctx} /><Key key={n ?? 0} /><input type="hidden" name="task" value={task} /></>;

export function SubjectForm({ ctx, task, options, now }: Base & { options: SubjectOption[]; now: string | null }) {
  const { s, act, typed } = useTyped<ComplaintFormState>(subjectAction);
  const group = (kind: SubjectOption["kind"]) => options.filter((o) => o.kind === kind).map((o) => <option key={o.id} value={`${o.kind}:${o.id}`}>{`${o.name} · ${dayName(o.on)}`}</option>);
  return (
    <form action={act} aria-label="Pilih tindakan atau produk yang dikeluhkan" className={block}>
      <Hidden ctx={ctx} task={task} n={s.n} />
      <Field label={now ? "Ganti dengan" : "Terkait tindakan atau produk"} help="Tindakan dan produk pasien ini dalam 6 bulan terakhir.">{(c) => (
        <FormCombobox {...c} name="subject" required defaultValue={typed("subject")} searchPlaceholder="Cari nama…">
          <option value="" disabled>Pilih tindakan atau produk</option>
          {group("tindakan")}{group("produk")}
        </FormCombobox>
      )}</Field>
      <FormNotice answer={s} />
      <SubmitButton variant="outline" className={fit}>Simpan</SubmitButton>
    </form>
  );
}

// One line of the contact log. The day to call again is asked whenever the patient was not reached or is not better.
export function ContactForm({ ctx, task, today, klinis }: Base & { today: string; klinis: boolean }) {
  const { s, act, typed } = useTyped<ComplaintFormState>(contactAction);
  const [how, setHow] = useState("telepon");
  const [answer, setAnswer] = useState("");
  const plan = how === "rencana";
  const must = plan || answer === "belum" || answer === "tidak_terhubung";
  return (
    <form action={act} aria-label="Catat kontak dengan pasien" className={block}>
      <Hidden ctx={ctx} task={task} n={s.n} />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 @min-[36em]:grid-cols-2">
      <Field label="Yang dicatat">{(c) => (
        <FormSelect {...c} name="channel" required defaultValue={typed("channel", "telepon")} onValueChange={setHow}>
          {Object.entries(CHANNEL_LABEL).map(([k, l]) => <option key={k} value={k}>{k === "datang" ? "Pasien datang ke klinik" : `${l} ke pasien`}</option>)}
          <option value="rencana">Hanya tanggal menghubungi lagi</option>
        </FormSelect>
      )}</Field>
      {!plan && <Field label="Jawaban pasien">{(c) => (
        <FormSelect {...c} name="answer" required defaultValue={typed("answer")} onValueChange={setAnswer}>
          <option value="" disabled>Pilih jawaban</option>
          <option value="ya">{klinis ? "Sudah membaik" : "Sudah selesai menurut pasien"}</option>
          <option value="belum">{klinis ? "Belum membaik" : "Belum selesai menurut pasien"}</option>
          <option value="tidak_tahu">Terhubung, belum bisa menilai</option>
          {how !== "datang" && <option value="tidak_terhubung">Tidak terhubung</option>}
        </FormSelect>
      )}</Field>}
      <Field label={must ? "Hubungi lagi pada" : "Hubungi lagi pada (opsional)"}>{(c) => (
        <FormDatePicker {...c} name="next_on" required={must} min={today} max={addDays(today, 60)} defaultValue={typed("next_on")} />
      )}</Field>
      {!plan && <Field label="Catatan (opsional)" help={klinis ? "Hanya dibaca tim klinis dan Anda." : undefined}>{(c) => <input {...c} name="note" minLength={3} maxLength={500} defaultValue={typed("note")} placeholder="Contoh: Telepon setelah 17.00" className={FIELD_INPUT} />}</Field>}
      </div>
      <FormNotice answer={s} />
      <SubmitButton variant="outline" className={fit}>{plan ? "Simpan Tanggal" : "Catat Kontak"}</SubmitButton>
    </form>
  );
}

const Area = ({ typed }: { typed: (name: string, first?: string) => string }) => (
  <Field label="Yang terlihat di foto">{(c) => (
    <FormSelect {...c} name="area" required defaultValue={typed("area", "face")}>
      <option value="face">Wajah</option>
      <option value="body">Tubuh, tanpa area pribadi</option>
    </FormSelect>
  )}</Field>
);

// The photo is encoded again in this browser, so the place and the device of the phone never leave it.
export function PhotoForm({ ctx, task }: Base) {
  const { s, act, typed } = useTyped<ComplaintFormState>(photoAction);
  const [photo, setPhoto] = useState<Blob>();
  const [wrong, setWrong] = useState<string>();
  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.currentTarget.files?.[0];
    setPhoto(undefined);
    setWrong(undefined);
    if (!f) return;
    try {
      setPhoto((await preparePhoto(f)).full);
    } catch {
      setWrong("Foto ini tidak utuh atau tidak bisa dibaca. Pilih lagi fotonya, atau pilih foto JPEG atau PNG lain.");
    }
  }
  return (
    <form action={(f) => { if (photo) f.set("full", photo, `foto.${extension(photo)}`); act(f); }} aria-label="Tambah foto keluhan" className={block}>
      <Hidden ctx={ctx} task={task} n={s.n} />
      <Field label="Foto" error={wrong}>{(c) => <FileInput {...c} accept="image/*" onChange={pick} />}</Field>
      <Area typed={typed} />
      <FormNotice answer={s} />
      <SubmitButton variant="outline" className={fit}>Tambah Foto</SubmitButton>
    </form>
  );
}
export function ChatPhotoForm({ ctx, task, id, label }: Base & { id: string; label: string }) {
  const { s, act, typed } = useTyped<ComplaintFormState>(photoAction);
  return (
    <li className="grid min-w-0 gap-3 py-3 first:pt-0 last:pb-0">
      <span className="text-sm font-medium">{label}</span>
      <MessagePhoto id={id} label={label} />
      <form action={act} aria-label={`Pakai ${label}`} className={block}>
        <Hidden ctx={ctx} task={task} n={s.n} /><input type="hidden" name="message" value={id} />
        <Area typed={typed} />
        <FormNotice answer={s} />
        <SubmitButton variant="outline" className={fit}>Pakai di Keluhan</SubmitButton>
      </form>
    </li>
  );
}
export function PhotoRemoveForm({ ctx, task, photo }: Base & { photo: string }) {
  const { s, act, typed } = useTyped<ComplaintFormState>(photoRemoveAction);
  return (
    <Disclosure summary="Hapus foto" tone="danger">
      <form action={act} aria-label="Hapus foto dari keluhan" className={`${block} pt-2`}>
        <Hidden ctx={ctx} task={task} n={s.n} /><input type="hidden" name="photo" value={photo} />
        <Field label="Alasan menghapus">{(c) => <input {...c} name="reason" required minLength={3} maxLength={300} defaultValue={typed("reason")} placeholder="Contoh: Foto pasien lain" className={FIELD_INPUT} />}</Field>
        <FormNotice answer={s} />
        <SubmitButton variant="destructive" className={fit}>Hapus Foto</SubmitButton>
      </form>
    </Disclosure>
  );
}
export const More = ({ summary, children }: { summary: string; children: React.ReactNode }) => <Disclosure summary={summary}><div className="pt-3">{children}</div></Disclosure>;
