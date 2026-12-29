"use client";
// WhatsApp of a clinic (VW-3): the account, its numbers and their state, connected by the KlinikMu team. The database checks role, second factor and clinic.
import { useState } from "react";
import { formatPhone } from "../../../../lib/phone";
import { waNumber } from "../../../../modules/vendor/demo/labels";
import { Facts } from "../../../../components/templates/facts";
import { FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { NativeSelect } from "../../../../components/ui/native-select";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";
import { ConfirmButton } from "../../_lib/confirm-button";
import { usePost } from "../../_lib/use-post";
import { ACTIONS, CHECK, DANGER, FORM, MUTED, TEXT } from "../parts";

export type WhatsappView = { state: string; connected: boolean; note: string | null; verification: string | null; limit: string | null;
  numbers: { id: string; name: string; phone: string; where: string; state: string; quality: { label: string; tone: StatusTone } | null }[]; free: { id: string; name: string }[]; brandFree: boolean };

export function WhatsappSection({ tenantId, clinic, v, mayChange, connectable: installed, appNumbers, running }: { tenantId: string; clinic: string; v: WhatsappView; mayChange: boolean; connectable: boolean; appNumbers: boolean; running: boolean }) {
  const { busy, run, setError, alert } = usePost();
  const [form, setForm] = useState<"connect" | "number" | "end" | null>(null);
  // one key for one filled form: a second press is the same request
  const [key, setKey] = useState("");
  const start = (f: "connect" | "number" | "end") => { setKey(crypto.randomUUID()); setError(undefined); setForm(f); };
  const stop = <Button type="button" variant="outline" onClick={() => { setError(undefined); setForm(null); }}>Batal</Button>;
  const text = (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); const f = new FormData(e.currentTarget); return (k: string) => String(f.get(k) ?? "").trim(); };
  // the database links a clinic in Penyiapan or Aktif only (waba_clinic_state); ending a link stays possible
  const connectable = installed && running;
  const room = v.brandFree || v.free.length > 0;
  return (
    <FormSection id="whatsapp" title="WhatsApp" stacked>
      <Facts rows={[
        ["Akun", v.state],
        v.verification && ["Verifikasi bisnis Meta", v.verification],
        v.limit && ["Batas kirim", v.limit],
        ...v.numbers.map((n) => [n.where, <>{formatPhone(n.phone)} · {n.state}{n.quality && <> · <StatusBadge tone={n.quality.tone}>{n.quality.label}</StatusBadge></>}</>] as const),
      ]} />
      {v.note && <p className={TEXT}>{v.note}</p>}
      {!running && <p className={MUTED}>WhatsApp hanya bisa dihubungkan saat klinik dalam Penyiapan atau Aktif.</p>}
      {running && !installed && <p className={MUTED}>Menghubungkan WhatsApp dari sini belum tersedia di server ini. Sambungan ke Meta belum dipasang.</p>}
      {!form && alert}
      {!form && (
        <div className={`${ACTIONS} empty:hidden`}>
          {mayChange && connectable && !v.connected && <Button type="button" variant="outline" onClick={() => start("connect")}>Hubungkan WhatsApp</Button>}
          {mayChange && connectable && v.connected && room && <Button type="button" variant="outline" onClick={() => start("number")}>Tambah Nomor</Button>}
          {connectable && v.connected && <Button type="button" variant="outline" aria-disabled={busy} aria-busy={busy} onClick={() => run("waba-check", { tenantId })}>Periksa Lagi</Button>}
          {mayChange && v.connected && <Button type="button" variant="outline" className={DANGER} onClick={() => start("end")}>Putuskan</Button>}
        </div>
      )}
      {form === "connect" && (
        <form method="post" className={FORM} aria-label="WhatsApp" onSubmit={(e) => run("waba-connect", { tenantId, key, code: text(e)("code") })}>
          <Field id="wa-bisnis" label="ID bisnis klinik di Meta" help="Klinik mendaftar dulu lewat tautan pendaftaran WhatsApp dari Meta. ID-nya ada di Setelan Bisnis Meta milik klinik, bagian Info Bisnis.">
            {(c) => <FormInput {...c} name="code" inputMode="numeric" pattern="[0-9]{5,32}" maxLength={32} placeholder="Contoh: 942647313864044" autoComplete="off" required autoFocus />}
          </Field>
          {alert}
          <div className={ACTIONS}>{stop}<Button type="submit" aria-disabled={busy} aria-busy={busy}>Hubungkan</Button></div>
        </form>
      )}
      {form === "number" && (
        <form method="post" className={FORM} aria-label="WhatsApp" onSubmit={(e) => {
          const g = text(e);
          run("waba-number", { tenantId, key, phone: waNumber(g("phone")), phoneNumberId: g("phoneNumberId"), branchId: g("branch") || null, coexistence: g("coexistence") === "1" });
        }}>
          <Field id="wa-nomor" label="Nomor WhatsApp">{(c) => <FormInput {...c} name="phone" type="tel" maxLength={24} placeholder="0812 3456 7890" required autoFocus />}</Field>
          <Field id="wa-id" label="ID nomor di Meta" help="Angka di WhatsApp Manager, bagian Nomor telepon. Bukan nomor teleponnya.">
            {(c) => <FormInput {...c} name="phoneNumberId" placeholder="Contoh: 106540352242922" inputMode="numeric" pattern="[0-9]{5,32}" maxLength={32} required />}
          </Field>
          <Field id="wa-cabang" label="Dipakai untuk">
            {(c) => (
              <NativeSelect {...c} name="branch" defaultValue={v.brandFree ? "" : v.free[0]?.id}>
                {v.brandFree && <option value="">Semua cabang</option>}
                {v.free.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </NativeSelect>
            )}
          </Field>
          {appNumbers && <label className={CHECK}><input type="checkbox" name="coexistence" value="1" />Tetap dipakai di aplikasi WhatsApp Business</label>}
          {alert}
          <div className={ACTIONS}>{stop}<Button type="submit" aria-disabled={busy} aria-busy={busy}>Tambah Nomor</Button></div>
        </form>
      )}
      {form === "end" && (
        <form method="post" className={FORM} aria-label="WhatsApp" onSubmit={(e) => e.preventDefault()}>
          <Field id="wa-alasan" label="Alasan memutuskan">{(c) => <FormInput {...c} name="reason" minLength={3} maxLength={300} placeholder="Contoh: Klinik ganti akun Meta" required autoFocus />}</Field>
          {alert}
          <div className={ACTIONS}>
            {stop}
            <ConfirmButton label="Putuskan WhatsApp" busy={busy} question={`Putuskan WhatsApp ${clinic}? Semua nomornya berhenti mengirim dan menerima di aplikasi. Owner diberi tahu.`}
              check={() => { const ok = reason().length >= 3; if (!ok) setError("Tulis alasannya dulu."); return ok; }} onConfirm={() => run("waba-end", { tenantId, reason: reason() })} />
          </div>
        </form>
      )}
    </FormSection>
  );
}
const reason = () => (document.getElementById("wa-alasan") as HTMLInputElement | null)?.value.trim() ?? "";
