"use client";
// WhatsApp of a clinic (VW-3): the account, its numbers and their state, connected by the KlinikMu team. The database checks role, second factor and clinic.
import { useState } from "react";
import { formatPhone } from "../../../../lib/phone";
import { waNumber } from "../../../../modules/vendor/demo/labels";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";
import { ConfirmButton } from "../../_lib/confirm-button";
import { usePost } from "../../_lib/use-post";
import s from "../../_lib/console.module.css";

export type WhatsappView = { state: string; connected: boolean; note: string | null; verification: string | null; limit: string | null;
  numbers: { id: string; name: string; phone: string; where: string; state: string; quality: { label: string; tone: StatusTone } | null }[]; free: { id: string; name: string }[]; brandFree: boolean };

export function WhatsappSection({ tenantId, clinic, v, mayChange, connectable: installed, appNumbers, running }: { tenantId: string; clinic: string; v: WhatsappView; mayChange: boolean; connectable: boolean; appNumbers: boolean; running: boolean }) {
  const { busy, run, setError, alert } = usePost();
  const [form, setForm] = useState<"connect" | "number" | "end" | null>(null);
  // one key for one filled form: a second press is the same request
  const [key, setKey] = useState("");
  const start = (f: "connect" | "number" | "end") => { setKey(crypto.randomUUID()); setError(undefined); setForm(f); };
  const stop = <button type="button" className={s.plain} onClick={() => { setError(undefined); setForm(null); }}>Batal</button>;
  const text = (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); const f = new FormData(e.currentTarget); return (k: string) => String(f.get(k) ?? "").trim(); };
  // the database links a clinic in Penyiapan or Aktif only (waba_clinic_state); ending a link stays possible
  const connectable = installed && running;
  const room = v.brandFree || v.free.length > 0;
  return (
    <section className={s.section} aria-labelledby="whatsapp">
      <h2 id="whatsapp" className={s.sectionTitle}>WhatsApp</h2>
      <dl className={s.facts}>
        <div><dt>Akun</dt><dd>{v.state}</dd></div>
        {v.verification && <div><dt>Verifikasi bisnis Meta</dt><dd>{v.verification}</dd></div>}
        {v.limit && <div><dt>Batas kirim</dt><dd>{v.limit}</dd></div>}
        {v.numbers.map((n) => <div key={n.id}><dt>{n.where}</dt><dd>{formatPhone(n.phone)} · {n.state}{n.quality && <> · <StatusBadge tone={n.quality.tone}>{n.quality.label}</StatusBadge></>}</dd></div>)}
      </dl>
      {v.note && <div className={s.box}><p className={s.boxText}>{v.note}</p></div>}
      {!running && <div className={s.box}><p className={s.boxMuted}>WhatsApp hanya bisa dihubungkan saat klinik dalam Penyiapan atau Aktif.</p></div>}
      {running && !installed && <div className={s.box}><p className={s.boxMuted}>Menghubungkan WhatsApp dari sini belum tersedia di server ini. Sambungan ke Meta belum dipasang.</p></div>}
      {!form && alert}
      {!form && (
        <div className={s.actions}>
          {mayChange && connectable && !v.connected && <button type="button" className={s.plain} onClick={() => start("connect")}>Hubungkan WhatsApp</button>}
          {mayChange && connectable && v.connected && room && <button type="button" className={s.plain} onClick={() => start("number")}>Tambah Nomor</button>}
          {connectable && v.connected && <button type="button" className={s.plain} aria-disabled={busy} aria-busy={busy} onClick={() => run("waba-check", { tenantId })}>Periksa Lagi</button>}
          {mayChange && v.connected && <button type="button" className={s.dangerQuiet} onClick={() => start("end")}>Putuskan</button>}
        </div>
      )}
      {form === "connect" && (
        <form method="post" className={s.fieldset} aria-labelledby="whatsapp" onSubmit={(e) => run("waba-connect", { tenantId, key, code: text(e)("code") })}>
          <div className={s.field}>
            <label className={s.label} htmlFor="wa-bisnis">ID bisnis klinik di Meta</label>
            <input className={s.input} id="wa-bisnis" name="code" inputMode="numeric" pattern="[0-9]{5,32}" maxLength={32} placeholder="Contoh: 942647313864044" autoComplete="off" required autoFocus aria-describedby="wa-bisnis-bantuan" />
            <p className={s.help} id="wa-bisnis-bantuan">Klinik mendaftar dulu lewat tautan pendaftaran WhatsApp dari Meta. ID-nya ada di Setelan Bisnis Meta milik klinik, bagian Info Bisnis.</p>
          </div>
          {alert}
          <div className={s.actions}>{stop}<button type="submit" className={s.primary} aria-disabled={busy} aria-busy={busy}>Hubungkan</button></div>
        </form>
      )}
      {form === "number" && (
        <form method="post" className={s.fieldset} aria-labelledby="whatsapp" onSubmit={(e) => {
          const g = text(e);
          run("waba-number", { tenantId, key, phone: waNumber(g("phone")), phoneNumberId: g("phoneNumberId"), branchId: g("branch") || null, coexistence: g("coexistence") === "1" });
        }}>
          <div className={s.field}>
            <label className={s.label} htmlFor="wa-nomor">Nomor WhatsApp</label>
            <input className={s.input} id="wa-nomor" name="phone" type="tel" maxLength={24} placeholder="0812 3456 7890" required autoFocus />
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor="wa-id">ID nomor di Meta</label>
            <input className={s.input} id="wa-id" name="phoneNumberId" placeholder="Contoh: 106540352242922" inputMode="numeric" pattern="[0-9]{5,32}" maxLength={32} required aria-describedby="wa-id-bantuan" />
            <p className={s.help} id="wa-id-bantuan">Angka di WhatsApp Manager, bagian Nomor telepon. Bukan nomor teleponnya.</p>
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor="wa-cabang">Dipakai untuk</label>
            <select className={s.input} id="wa-cabang" name="branch" defaultValue={v.brandFree ? "" : v.free[0]?.id}>
              {v.brandFree && <option value="">Semua cabang</option>}
              {v.free.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          {appNumbers && <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="coexistence" value="1" className="mt-0.5" />Tetap dipakai di aplikasi WhatsApp Business</label>}
          {alert}
          <div className={s.actions}>{stop}<button type="submit" className={s.primary} aria-disabled={busy} aria-busy={busy}>Tambah Nomor</button></div>
        </form>
      )}
      {form === "end" && (
        <form method="post" className={s.fieldset} aria-labelledby="whatsapp" onSubmit={(e) => e.preventDefault()}>
          <div className={s.field}>
            <label className={s.label} htmlFor="wa-alasan">Alasan memutuskan</label>
            <input className={s.input} id="wa-alasan" name="reason" minLength={3} maxLength={300} placeholder="Contoh: Klinik ganti akun Meta" required autoFocus />
          </div>
          {alert}
          <div className={s.actions}>
            {stop}
            <ConfirmButton label="Putuskan WhatsApp" busy={busy} question={`Putuskan WhatsApp ${clinic}? Semua nomornya berhenti mengirim dan menerima di aplikasi. Owner diberi tahu.`}
              check={() => { const ok = reason().length >= 3; if (!ok) setError("Tulis alasannya dulu."); return ok; }} onConfirm={() => run("waba-end", { tenantId, reason: reason() })} />
          </div>
        </form>
      )}
    </section>
  );
}
const reason = () => (document.getElementById("wa-alasan") as HTMLInputElement | null)?.value.trim() ?? "";
