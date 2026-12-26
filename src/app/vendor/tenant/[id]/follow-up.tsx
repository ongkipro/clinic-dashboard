"use client";
// Kontak and Catatan of a clinic (0402): whom KlinikMu calls, and what was agreed. Never patient data: the forms say so. A note is not
// changed; its writer or a platform owner takes it back and it stays in the record as withdrawn.
import { useState } from "react";
import { formatPhone } from "../../../../lib/phone";
import { waNumber } from "../../../../modules/vendor/demo/labels";
import { ConfirmButton } from "../../_lib/confirm-button";
import { usePost } from "../../_lib/use-post";
import s from "../../_lib/console.module.css";

export type ContactView = { name: string; position: string; whatsapp: string | null; email: string | null; saved: string; at: string };

export function ContactSection({ tenantId, contact }: { tenantId: string; contact: ContactView | null }) {
  const [open, setOpen] = useState(false);
  const { busy, run, setError, alert } = usePost();
  return (
    <section className={s.section} aria-labelledby="kontak">
      <div className={s.header}>
        <h2 id="kontak" className={s.sectionTitle}>Kontak klinik</h2>
        {!open && <button type="button" className={s.plain} onClick={() => setOpen(true)}>{contact ? "Ubah" : "Tambah Kontak"}</button>}
      </div>
      {!open && contact && (
        <dl className={s.facts}>
          <div><dt>{contact.position}</dt><dd>{contact.name}</dd></div>
          {contact.whatsapp && <div><dt>WhatsApp</dt><dd><a className={s.rowLink} href={`https://wa.me/${contact.whatsapp.slice(1)}`} target="_blank" rel="noopener noreferrer">{formatPhone(contact.whatsapp)}</a></dd></div>}
          {contact.email && <div><dt>Email</dt><dd><a className={s.rowLink} href={`mailto:${contact.email}`}>{contact.email}</a></dd></div>}
          <div><dt>Disimpan</dt><dd>{contact.saved}</dd></div>
        </dl>
      )}
      {!open && !contact && <div className={s.box}><p className={s.boxMuted}>Catat siapa yang dihubungi KlinikMu. Akun staf klinik tidak terbaca di konsol ini.</p></div>}
      {open && (
        <form
          method="post"
          className={s.fieldset}
          aria-labelledby="kontak"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const v = (k: string) => String(f.get(k) ?? "").trim();
            if (!v("whatsapp") && !v("email")) return setError("Isi nomor WhatsApp atau email, paling sedikit salah satu.");
            run("clinic-contact-set", { tenantId, name: v("name"), position: v("position"), whatsapp: v("whatsapp") && waNumber(v("whatsapp")), email: v("email"), seen: contact?.at ?? null });
          }}
        >
          <div className={s.field}>
            <label className={s.label} htmlFor="kontak-nama">Nama</label>
            <input className={s.input} id="kontak-nama" name="name" minLength={2} maxLength={120} defaultValue={contact?.name} placeholder="Contoh: Ibu Rina" required autoFocus />
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor="kontak-jabatan">Jabatan</label>
            <input className={s.input} id="kontak-jabatan" name="position" minLength={2} maxLength={60} defaultValue={contact?.position} placeholder="Contoh: Owner" required />
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor="kontak-wa">WhatsApp</label>
            <input className={s.input} id="kontak-wa" name="whatsapp" type="tel" maxLength={24} defaultValue={contact?.whatsapp ?? ""} placeholder="0812 3456 7890" />
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor="kontak-email">Email</label>
            <input className={s.input} id="kontak-email" name="email" type="email" maxLength={254} defaultValue={contact?.email ?? ""} placeholder="nama@klinik.id" />
          </div>
          {alert}
          <div className={s.actions}>
            <button type="button" className={s.plain} onClick={() => { setError(undefined); setOpen(false); }}>Batal</button>
            <button type="submit" className={s.primary} aria-disabled={busy} aria-busy={busy}>Simpan</button>
          </div>
        </form>
      )}
    </section>
  );
}

export type NoteView = { id: string; at: string; by: string; body: string | null; canWithdraw: boolean };

export function NotesSection({ tenantId, notes }: { tenantId: string; notes: NoteView[] }) {
  const { busy, run, setError, alert } = usePost();
  // One key for one written note: a repeat after a lost answer is the same note.
  const [key] = useState(() => crypto.randomUUID());
  return (
    <section className={s.section} aria-labelledby="catatan">
      <h2 id="catatan" className={s.sectionTitle}>Catatan</h2>
      <form
        method="post"
        className={s.fieldset}
        aria-labelledby="catatan"
        onSubmit={(e) => {
          e.preventDefault();
          const body = String(new FormData(e.currentTarget).get("body") ?? "").trim();
          if (body.length < 3) return setError("Tulis catatannya dulu.");
          run("clinic-note-add", { tenantId, key, body });
        }}
      >
        <div className={s.field}>
          <label className={s.label} htmlFor="catatan-isi">Tulis catatan</label>
          <textarea className={s.input} id="catatan-isi" name="body" rows={2} maxLength={500} placeholder="Contoh: Owner minta pelatihan kasir hari Senin" aria-describedby="catatan-bantuan" />
          <p className={s.help} id="catatan-bantuan">Dibaca tim KlinikMu. Jangan menulis data pasien.</p>
        </div>
        {alert}
        <div className={s.actions}><button type="submit" className={s.plain} aria-disabled={busy} aria-busy={busy}>Simpan Catatan</button></div>
      </form>
      {notes.length > 0 && (
        <ul className={`${s.facts} list-none`} aria-label="Catatan tersimpan">
          {notes.map((n) => (
            <li key={n.id} className="grid gap-1">
              <p className={s.boxMuted}>{n.at} · {n.by}</p>
              <p className={`${n.body === null ? s.boxMuted : s.boxText} whitespace-pre-line`}>{n.body ?? "Catatan ini ditarik."}</p>
              {n.canWithdraw && <ConfirmButton label="Tarik Catatan" tone="plain" question="Tarik catatan ini? Isinya tidak tampil lagi, tetapi penulis dan waktunya tetap tercatat." busy={busy} onConfirm={() => run("clinic-note-withdraw", { noteId: n.id })} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
