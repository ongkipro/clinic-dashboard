"use client";
// The two acts of KlinikMu on a clinic's API access (drizzle/0431). The database checks role and second factor and writes the log.
import { useState } from "react";
import { FormFoot } from "../../../components/templates/form-page";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { Textarea } from "../../../components/ui/textarea";
import { originOf } from "../../../modules/public-api/labels";
import { AskDialog } from "../_lib/ask-dialog";
import { ConfirmButton } from "../_lib/confirm-button";
import { usePost } from "../_lib/use-post";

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
    <form method="post" className="grid min-w-0 gap-4 pt-2" aria-label="Pemeriksaan pengunjung" onSubmit={(e) => e.preventDefault()}>
      <Field id={`alamat-${tenant}`} label="Alamat situs klinik" help="Satu alamat per baris. Masukkan dulu alamatnya ke widget Turnstile di Cloudflare, baru catat di sini.">
        {(c) => <Textarea {...c} rows={2} maxLength={600} value={text} onChange={(e) => setText(e.target.value)} placeholder="www.klinikanda.co.id" autoCapitalize="none" autoCorrect="off" spellCheck={false} />}
      </Field>
      <Field id={`widget-${tenant}`} label="Nomor widget Turnstile">
        {(c) => <FormInput {...c} inputMode="numeric" maxLength={2} value={no} onChange={(e) => setNo(e.target.value)} placeholder="Contoh: 2" />}
      </Field>
      {alert}
      <FormFoot>
        {hosts.length > 0 && <ConfirmButton label="Tutup Pembuatan Janji" busy={busy} question="Tutup pembuatan janji lewat API untuk klinik ini? Membaca data tetap bisa." onConfirm={() => void run("api-human", { tenant, hosts: [], slot: null, seen })} />}
        <ConfirmButton tone="primary" label="Catat Siap" busy={busy} check={check} question={`${names().filter(Boolean).join(", ")} sudah ada di widget Turnstile nomor ${no}? Kunci server klinik ini bisa membuat janji.`}
          onConfirm={() => void run("api-human", { tenant, hosts: names(), slot: Number(no), seen })} />
      </FormFoot>
    </form>
  );
}

export function WithdrawForm({ id, name }: { id: string; name: string }) {
  const { busy, run, setError, alert } = usePost();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="text-destructive hover:bg-danger-soft" aria-haspopup="dialog" aria-label={`Cabut kunci ${name}`} onClick={() => { setError(""); setOpen(true); }}>Cabut</Button>
      {open && (
        <AskDialog title={`Cabut kunci ${name}`} onClose={() => setOpen(false)}>
          <form method="post" className="grid min-w-0 gap-4" onSubmit={(e) => { e.preventDefault(); void run("api-key-withdraw", { id, reason: String(new FormData(e.currentTarget).get("reason") ?? "").trim() }); }}>
            <Field id={`cabut-${id}`} label={`Alasan mencabut ${name}`} help="Situs yang memakainya berhenti saat itu juga. Klinik membaca alasan ini.">
              {(c) => <FormInput {...c} name="reason" minLength={3} maxLength={300} placeholder="Contoh: Kunci server terlihat di halaman web" required />}
            </Field>
            {alert}
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Batal</Button>
              <Button type="submit" variant="destructive" aria-disabled={busy} aria-busy={busy}>Cabut Kunci</Button>
            </div>
          </form>
        </AskDialog>
      )}
    </>
  );
}
