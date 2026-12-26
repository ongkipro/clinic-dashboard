"use client";
// Konsol Vendor > Desain Situs Klinik: choose a design for the preview, switch it on, take the default back (vendor_console_site_design_step, drizzle/0429).
import { useState } from "react";
import { NativeSelect } from "../../../components/ui/native-select";
import { ConfirmButton } from "../_lib/confirm-button";
import { usePost } from "../_lib/use-post";
import s from "../_lib/console.module.css";

type Choice = { key: string; label: string };

export function PreviewForm({ tenant, clinic, designs, now }: { tenant: string; clinic: string; designs: Choice[]; now?: string }) {
  const { busy, run, alert } = usePost();
  const [design, setDesign] = useState(designs[0]?.key ?? "");
  const id = `desain-${tenant}`;
  return (
    <form method="post" className={s.form} aria-label={`Pilih desain untuk ${clinic}`} onSubmit={(e) => { e.preventDefault(); void run("site-design-step", { tenant, step: "preview", design }); }}>
      <div className={s.field}>
        <label className={s.label} htmlFor={id}>{now ? "Ganti pratinjau dengan" : "Desain"}</label>
        <NativeSelect id={id} value={design} onChange={(e) => setDesign(e.target.value)}>
          {designs.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
        </NativeSelect>
      </div>
      {alert}
      <div className={s.actions}>
        <button type="submit" className={s.plain} aria-disabled={busy} aria-busy={busy}>Siapkan Pratinjau</button>
      </div>
    </form>
  );
}

export function CancelPreview({ tenant }: { tenant: string }) {
  const { busy, run, alert } = usePost();
  return (
    <>
      <ConfirmButton tone="plain" label="Batalkan Pratinjau" question="Batalkan pratinjau ini? Situs klinik tidak berubah." busy={busy} onConfirm={() => void run("site-design-step", { tenant, step: "cancel" })} />
      {alert}
    </>
  );
}

export function ActivateForm({ tenant, clinic, design, label }: { tenant: string; clinic: string; design: string; label: string }) {
  const { busy, run, setError, alert } = usePost();
  const [decision, setDecision] = useState("");
  const [reason, setReason] = useState("");
  const check = () => {
    setError("");
    if (/^DEC-\d{3,5}$/i.test(decision.trim()) && reason.trim().length >= 3) return true;
    setError("Isi nomor keputusan (contoh DEC-240) dan alasannya.");
    return false;
  };
  return (
    <form method="post" className={s.form} aria-label={`Pakai ${label} untuk ${clinic}`} onSubmit={(e) => e.preventDefault()}>
      <div className={s.field}>
        <label className={s.label} htmlFor={`keputusan-${tenant}`}>Nomor keputusan</label>
        <input id={`keputusan-${tenant}`} className={s.input} value={decision} onChange={(e) => setDecision(e.target.value)} placeholder="DEC-240" maxLength={9} autoComplete="off" />
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor={`alasan-${tenant}`}>Alasan</label>
        <input id={`alasan-${tenant}`} className={s.input} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Tulis alasan keputusan" maxLength={300} autoComplete="off" />
        <p className={s.help}>Misalnya: klinik sudah menyetujui pratinjaunya. Tersimpan di riwayat desain klinik ini.</p>
      </div>
      {alert}
      <ConfirmButton tone="primary" label="Pakai Desain Ini" question={`Pakai ${label} di situs ${clinic}? Pasien langsung melihatnya.`} busy={busy} check={check}
        onConfirm={() => void run("site-design-step", { tenant, step: "activate", design, decision, reason })} />
    </form>
  );
}

export function BackToDefault({ tenant, clinic }: { tenant: string; clinic: string }) {
  const { busy, run, setError, alert } = usePost();
  const [reason, setReason] = useState("");
  const check = () => {
    setError("");
    if (reason.trim().length >= 3) return true;
    setError("Tulis alasannya dulu.");
    return false;
  };
  return (
    <form method="post" className={s.form} aria-label={`Kembali ke tampilan standar untuk ${clinic}`} onSubmit={(e) => e.preventDefault()}>
      <div className={s.field}>
        <label className={s.label} htmlFor={`kembali-${tenant}`}>Alasan kembali ke tampilan standar</label>
        <input id={`kembali-${tenant}`} className={s.input} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Tulis alasan kembali" maxLength={300} autoComplete="off" />
      </div>
      {alert}
      <ConfirmButton label="Kembali ke Tampilan Standar" question={`Kembalikan situs ${clinic} ke tampilan standar? Pasien langsung melihatnya.`} busy={busy} check={check}
        onConfirm={() => void run("site-design-step", { tenant, step: "end", reason })} />
    </form>
  );
}
