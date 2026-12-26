"use client";
// The acts on one domain. The database checks role, second factor and that the confirming person is another one.
import { useState } from "react";
import { ConfirmButton } from "../_lib/confirm-button";
import { usePost } from "../_lib/use-post";
import s from "../_lib/console.module.css";

export function DomainActions({ d, scope, mayStop }: {
  d: { id: string; name: string; state: string; step: string | null; mine: boolean; slot: number | null; noted: "all" | "turnstile" | null }; scope: "all" | "turnstile"; mayStop: boolean;
}) {
  const { busy, run, alert } = usePost();
  const [stopping, setStopping] = useState(false);
  const step = (step: string, more: object = {}) => run("domain-step", { id: d.id, step, ...more });
  if (stopping) {
    return (
      <form method="post" className={s.fieldset} onSubmit={(e) => { e.preventDefault(); step("stop", { reason: String(new FormData(e.currentTarget).get("reason") ?? "").trim() }); }}>
        {alert}
        <div className={s.field}>
          <label className={s.label} htmlFor={`henti-${d.id}`}>Alasan menghentikan {d.name}</label>
          <input className={s.input} id={`henti-${d.id}`} name="reason" minLength={3} maxLength={300} placeholder="Contoh: Klinik meminta lewat telepon" required autoFocus />
          <p className={s.help}>Situs klinik kembali ke subdomain saat itu juga. Owner dan Admin Pusat diberi tahu.</p>
        </div>
        <div className={s.actions}>
          <button type="button" className={s.plain} onClick={() => setStopping(false)}>Batal</button>
          <button type="submit" className={s.danger} aria-disabled={busy}>{busy ? "Menghentikan…" : "Hentikan Domain"}</button>
        </div>
      </form>
    );
  }
  return (
    <>
      {alert}
      <div className={s.actions}>
        {d.step === "record" && d.slot !== null && <ConfirmButton label="Catat Sudah Dipasang" tone="plain" busy={busy} onConfirm={() => step("record", { scope })}
          question={scope === "all" ? `Custom hostname ${d.name} dan sertifikatnya aktif di Cloudflare, dan namanya ada di widget Turnstile nomor ${d.slot}? Orang lain akan memastikannya.` : `Domain ini sudah ada di widget Turnstile nomor ${d.slot}? Orang lain akan memastikannya.`} />}
        {d.step === "confirm" && !d.mine && <ConfirmButton label="Pastikan" tone="primary" busy={busy} onConfirm={() => step("confirm", { scope: d.noted })} question={d.noted === "turnstile" ? `Anda sudah melihat sendiri bahwa ${d.name} ada di widget Turnstile?` : `Anda sudah melihat sendiri bahwa custom hostname ${d.name}, sertifikatnya, dan namanya di widget Turnstile terpasang di Cloudflare?`} />}
        {d.step === "confirm" && <ConfirmButton label="Batalkan Catatan" tone="plain" busy={busy} onConfirm={() => step("undo")} question={`Batalkan catatan pemasangan ${d.name}?`} />}
        {d.step === "clean" && <ConfirmButton label="Catat Sudah Dihapus" tone="plain" busy={busy} onConfirm={() => step("clean")} question={`${d.name} sudah dihapus di Cloudflare?`} />}
        {d.state !== "removed" && d.step !== "confirm" && <button type="button" className={s.plain} aria-disabled={busy} onClick={() => step("retry")}>Periksa Ulang</button>}
        {mayStop && d.state !== "removed" && <button type="button" className={s.dangerQuiet} aria-disabled={busy} onClick={() => setStopping(true)}>Hentikan</button>}
      </div>
    </>
  );
}
