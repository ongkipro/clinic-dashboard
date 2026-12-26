"use client";
// The two acts of KlinikMu on a clinic's API access (drizzle/0431). The database checks role and second factor and writes the log.
import { useState } from "react";
import { originOf } from "../../../modules/public-api/labels";
import { ConfirmButton } from "../_lib/confirm-button";
import { usePost } from "../_lib/use-post";
import s from "../_lib/console.module.css";

export function HumanForm({ tenant, hosts, slot, seen }: { tenant: string; hosts: string[]; slot: number | null; seen: string | null }) {
  const { busy, run, setError, alert } = usePost();
  const [text, setText] = useState(hosts.join("\n"));
  const [no, setNo] = useState(slot ? String(slot) : "1");
  const names = () => [...new Set(text.split(/[\s,]+/).filter(Boolean))].map((x) => { const o = originOf(x); return o && !new URL(o).port ? new URL(o).hostname : null; });
  const check = () => {
    const n = names();
    if (n.length === 0 || n.length > 5 || n.includes(null)) return setError("Tulis satu sampai lima alamat situs, misalnya www.klinikanda.co.id."), false;
    if (!/^([1-9]|1\d|20)$/.test(no.trim())) return setError("Nomor widget 1 sampai 20."), false;
    return true;
  };
  return (
    <form method="post" className={s.form} aria-label="Pemeriksaan pengunjung" onSubmit={(e) => e.preventDefault()}>
      <div className={s.field}>
        <label className={s.label} htmlFor={`alamat-${tenant}`}>Alamat situs klinik</label>
        <textarea id={`alamat-${tenant}`} className={s.input} rows={2} maxLength={600} value={text} onChange={(e) => setText(e.target.value)} placeholder="www.klinikanda.co.id" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        <p className={s.help}>Satu alamat per baris. Masukkan dulu alamatnya ke widget Turnstile di Cloudflare, baru catat di sini.</p>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor={`widget-${tenant}`}>Nomor widget Turnstile</label>
        <input id={`widget-${tenant}`} className={s.input} inputMode="numeric" maxLength={2} value={no} onChange={(e) => setNo(e.target.value)} placeholder="Contoh: 2" />
      </div>
      {alert}
      <div className={s.actions}>
        {hosts.length > 0 && <ConfirmButton label="Tutup Pembuatan Janji" busy={busy} question="Tutup pembuatan janji lewat API untuk klinik ini? Membaca data tetap bisa." onConfirm={() => void run("api-human", { tenant, hosts: [], slot: null, seen })} />}
        <ConfirmButton tone="primary" label="Catat Siap" busy={busy} check={check} question={`${names().filter(Boolean).join(", ")} sudah ada di widget Turnstile nomor ${no}? Kunci server klinik ini bisa membuat janji.`}
          onConfirm={() => void run("api-human", { tenant, hosts: names(), slot: Number(no), seen })} />
      </div>
    </form>
  );
}

export function WithdrawForm({ id, name }: { id: string; name: string }) {
  const { busy, run, alert } = usePost();
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className={s.dangerQuiet} aria-label={`Cabut kunci ${name}`} onClick={() => setOpen(true)}>Cabut</button>;
  return (
    <form method="post" className={s.fieldset} onSubmit={(e) => { e.preventDefault(); void run("api-key-withdraw", { id, reason: String(new FormData(e.currentTarget).get("reason") ?? "").trim() }); }}>
      {alert}
      <div className={s.field}>
        <label className={s.label} htmlFor={`cabut-${id}`}>Alasan mencabut {name}</label>
        <input className={s.input} id={`cabut-${id}`} name="reason" minLength={3} maxLength={300} placeholder="Contoh: Kunci server terlihat di halaman web" required autoFocus />
        <p className={s.help}>Situs yang memakainya berhenti saat itu juga. Klinik membaca alasan ini.</p>
      </div>
      <div className={s.actions}>
        <button type="button" className={s.plain} onClick={() => setOpen(false)}>Batal</button>
        <button type="submit" className={s.danger} aria-disabled={busy}>{busy ? "Mencabut…" : "Cabut Kunci"}</button>
      </div>
    </form>
  );
}
