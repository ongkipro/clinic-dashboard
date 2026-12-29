"use client";
// Kontak and Catatan of a clinic (0402): whom KlinikMu calls, and what was agreed. Never patient data: the forms say so. A note is not
// changed; its writer or a platform owner takes it back and it stays in the record as withdrawn.
import { useState } from "react";
import { formatPhone } from "../../../../lib/phone";
import { waNumber } from "../../../../modules/vendor/demo/labels";
import { Facts } from "../../../../components/templates/facts";
import { FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { Textarea } from "../../../../components/ui/textarea";
import { ConfirmButton } from "../../_lib/confirm-button";
import { usePost } from "../../_lib/use-post";
import { ACTIONS, FORM, LINK, MUTED, ROWS, TEXT } from "../parts";

export type ContactView = { name: string; position: string; whatsapp: string | null; email: string | null; saved: string; at: string };

export function ContactSection({ tenantId, contact }: { tenantId: string; contact: ContactView | null }) {
  const [open, setOpen] = useState(false);
  const { busy, run, setError, alert } = usePost();
  return (
    <FormSection id="kontak" title="Kontak klinik" stacked action={!open && <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>{contact ? "Ubah" : "Tambah Kontak"}</Button>}>
      {!open && contact && (
        <Facts rows={[
          [contact.position, contact.name],
          contact.whatsapp && ["WhatsApp", <a key="wa" className={LINK} href={`https://wa.me/${contact.whatsapp.slice(1)}`} target="_blank" rel="noopener noreferrer">{formatPhone(contact.whatsapp)}</a>],
          contact.email && ["Email", <a key="email" className={LINK} href={`mailto:${contact.email}`}>{contact.email}</a>],
          ["Disimpan", contact.saved],
        ]} />
      )}
      {!open && !contact && <p className={MUTED}>Catat siapa yang dihubungi KlinikMu. Akun staf klinik tidak terbaca di konsol ini.</p>}
      {open && (
        <form
          method="post"
          className={FORM}
          aria-label="Kontak klinik"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const v = (k: string) => String(f.get(k) ?? "").trim();
            if (!v("whatsapp") && !v("email")) return setError("Isi nomor WhatsApp atau email, paling sedikit salah satu.");
            run("clinic-contact-set", { tenantId, name: v("name"), position: v("position"), whatsapp: v("whatsapp") && waNumber(v("whatsapp")), email: v("email"), seen: contact?.at ?? null });
          }}
        >
          <Field id="kontak-nama" label="Nama">{(c) => <FormInput {...c} name="name" minLength={2} maxLength={120} defaultValue={contact?.name} placeholder="Contoh: Ibu Rina" required autoFocus />}</Field>
          <Field id="kontak-jabatan" label="Jabatan">{(c) => <FormInput {...c} name="position" minLength={2} maxLength={60} defaultValue={contact?.position} placeholder="Contoh: Owner" required />}</Field>
          <Field id="kontak-wa" label="WhatsApp">{(c) => <FormInput {...c} name="whatsapp" type="tel" maxLength={24} defaultValue={contact?.whatsapp ?? ""} placeholder="0812 3456 7890" />}</Field>
          <Field id="kontak-email" label="Email">{(c) => <FormInput {...c} name="email" type="email" maxLength={254} defaultValue={contact?.email ?? ""} placeholder="nama@klinik.id" />}</Field>
          {alert}
          <div className={ACTIONS}>
            <Button type="button" variant="outline" onClick={() => { setError(undefined); setOpen(false); }}>Batal</Button>
            <Button type="submit" aria-disabled={busy} aria-busy={busy}>Simpan</Button>
          </div>
        </form>
      )}
    </FormSection>
  );
}

export type NoteView = { id: string; at: string; by: string; body: string | null; canWithdraw: boolean };

export function NotesSection({ tenantId, notes }: { tenantId: string; notes: NoteView[] }) {
  const { busy, run, setError, alert } = usePost();
  // One key for one written note: a repeat after a lost answer is the same note.
  const [key] = useState(() => crypto.randomUUID());
  return (
    <FormSection id="catatan" title="Catatan" stacked>
      {notes.length > 0 ? (
        <ul className={ROWS} aria-label="Catatan tersimpan">
          {notes.map((n) => (
            <li key={n.id} className="grid min-w-0 gap-1">
              <p className={MUTED}>{n.at} · {n.by}</p>
              <p className={`${n.body === null ? MUTED : TEXT} whitespace-pre-line`}>{n.body ?? "Catatan ini ditarik."}</p>
              {n.canWithdraw && <div className={ACTIONS}><ConfirmButton label="Tarik Catatan" tone="plain" question="Tarik catatan ini? Isinya tidak tampil lagi, tetapi penulis dan waktunya tetap tercatat." busy={busy} onConfirm={() => run("clinic-note-withdraw", { noteId: n.id })} /></div>}
            </li>
          ))}
        </ul>
      ) : <p className={MUTED}>Belum ada catatan.</p>}
      {/* Folded until somebody writes. It is sent only while open and nothing here closes it, so a refused text stays in view. */}
      <Disclosure summary="Tulis catatan baru">
        <form
          method="post"
          className={`${FORM} pt-2`}
          aria-label="Catatan"
          onSubmit={(e) => {
            e.preventDefault();
            const body = String(new FormData(e.currentTarget).get("body") ?? "").trim();
            if (body.length < 3) return setError("Tulis catatannya dulu.");
            run("clinic-note-add", { tenantId, key, body });
          }}
        >
          <Field id="catatan-isi" label="Tulis catatan" help="Dibaca tim KlinikMu. Jangan menulis data pasien.">
            {(c) => <Textarea {...c} name="body" rows={2} maxLength={500} placeholder="Contoh: Owner minta pelatihan kasir hari Senin" />}
          </Field>
          <div className={ACTIONS}><Button type="submit" variant="outline" aria-disabled={busy} aria-busy={busy}>Simpan Catatan</Button></div>
        </form>
      </Disclosure>
      {/* outside the fold: the refusal of Tarik Catatan stands here too */}
      {alert}
    </FormSection>
  );
}
