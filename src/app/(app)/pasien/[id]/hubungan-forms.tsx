"use client";
// The two sheets of FF-6: how the patient wants to be served and reached, and Catat Kontak after a call or a chat outside the app.
import { useState } from "react";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { CONTACT_CHANNEL, REMINDER, type Wish } from "../../../../modules/patients/contact/words";
import { CHOICE } from "../../jadwal/labels";
import { PaperSheet } from "../../pelimpahan/forms";
import { contactAction, wishesAction } from "./hubungan-actions";

const box = "size-4 shrink-0 accent-primary";
export function WishForm({ ctx, patient, branch, wish, people, maySpecial }: { ctx: RenderedContext; patient: string; branch: string; wish: Wish | null; people: { id: string; name: string }[]; maySpecial: boolean }) {
  const gone = wish?.staff_id && !people.some((x) => x.id === wish.staff_id) ? { id: wish.staff_id, name: wish.staff ?? "Petugas lama" } : null;
  return (
    <PaperSheet ctx={ctx} action={wishesAction} label={wish ? "Ubah Catatan Layanan" : "Isi Catatan Layanan"} hidden={{ patient, branch, seen: wish?.id ?? "" }}
      note="Tampil saat membuat janji, saat pasien datang, di Pasienku, dan di Ruang Tindakan.">
      {(typed) => (
        <>
          <Field label="Petugas yang biasa menangani">{(c) => (
            <FormSelect {...c} name="staff" defaultValue={typed("staff", wish?.staff_id ?? "")}>
              <option value="">Siapa saja</option>
              {gone && <option value={gone.id}>{gone.name}</option>}
              {people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </FormSelect>
          )}</Field>
          <div className="flex min-w-0 flex-wrap gap-2">
            <label className={CHOICE}><input type="checkbox" name="closedRoom" value="1" defaultChecked={wish?.closed_room} className={box} />Minta ruang tertutup</label>
            <label className={CHOICE}><input type="checkbox" name="noCalls" value="1" defaultChecked={wish?.no_calls} className={box} />Jangan ditelepon</label>
            {maySpecial
              ? <label className={CHOICE}><input type="checkbox" name="special" value="1" defaultChecked={wish?.special} className={box} />Tamu khusus</label>
              : wish?.special && <input type="hidden" name="special" value="1" />}
          </div>
          <Field label="Pengingat janji lewat" help="Telepon: pasien ditelepon dari daftar Besok, tidak dikirimi pesan pengingat.">{(c) => (
            <FormSegmented {...c} name="reminder" defaultValue={typed("reminder", wish?.reminder ?? "whatsapp")} options={Object.entries(REMINDER).map(([value, label]) => ({ value, label }))} />
          )}</Field>
          <Field label="Catatan" help="Bukan kesehatan, bukan penilaian. Paling panjang 140 huruf. Pasien bisa meminta salinannya.">{(c) => (
            <input {...c} name="note" minLength={3} maxLength={140} defaultValue={typed("note", wish?.note ?? "")} placeholder="Contoh: Suka teh tanpa gula" className={FIELD_INPUT} />
          )}</Field>
        </>
      )}
    </PaperSheet>
  );
}

export function ContactForm({ ctx, patient, branch, name, today, noCalls }: { ctx: RenderedContext; patient: string; branch: string; name?: string; today: string; noCalls?: boolean }) {
  return (
    <PaperSheet ctx={ctx} action={contactAction} label="Catat Kontak" name={name && `Catat kontak ${name}`} hidden={{ patient, branch }} note={noCalls ? "Pasien ini minta jangan ditelepon." : "Untuk telepon, chat di luar aplikasi, atau bicara langsung."}>
      {(typed) => <ContactFields typed={typed} today={today} />}
    </PaperSheet>
  );
}
function ContactFields({ typed, today }: { typed: (name: string, first?: string) => string; today: string }) {
  const [result, setResult] = useState(typed("result"));
  return (
    <>
      <Field label="Lewat">{(c) => <FormSegmented {...c} name="channel" defaultValue={typed("channel", "phone")} options={Object.entries(CONTACT_CHANNEL).map(([value, label]) => ({ value, label }))} />}</Field>
      <Field label="Hasilnya">{(c) => (
        <FormSelect {...c} name="result" required value={result} onValueChange={setResult}>
          <option value="" disabled>Pilih hasil</option>
          <option value="dijawab">Dijawab</option>
          <option value="tidak_merespons">Tidak merespons</option>
          <option value="minta_dihubungi_lagi">Minta dihubungi lagi</option>
        </FormSelect>
      )}</Field>
      {result === "minta_dihubungi_lagi" && <Field label="Hubungi lagi tanggal">{(c) => <FormDatePicker {...c} name="next" required min={today} defaultValue={typed("next")} />}</Field>}
      <Field label="Catatan (boleh kosong)" help="Jangan tulis keluhan kesehatan di sini. Buat di Keluhan.">{(c) => <input {...c} name="note" minLength={3} maxLength={200} defaultValue={typed("note")} placeholder="Contoh: Minta jam setelah kerja" className={FIELD_INPUT} />}</Field>
    </>
  );
}
