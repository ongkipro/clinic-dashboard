"use client";
// Sesi Dukungan writers (HYG-AUDIT-2 G-03; PR-53, UX-44, 19 §3 "Ajukan sesi … durasi ≤ 2 jam; perpanjang sekali"). JSON POSTs to the
// three existing support-session entry points (vendor_console_support_open / _extend / _end): the database checks the role,
// the step-up, the tenant, the scope and that only the opener extends (once) or ends. No inline style (SEC-21 CSP).
import { useState } from "react";
import { CopyText } from "../../../components/ui/copy-text";
import { NativeSelect } from "../../../components/ui/native-select";
import { ConfirmButton } from "../_lib/confirm-button";
import { post } from "../_lib/post";
import s from "../_lib/console.module.css";

export function useRun() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function run(action: string, body: unknown) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const r = await post(action, body);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    window.location.reload();
  }
  const alert = error && <p className={s.alert} role="alert">{error}</p>;
  return { busy, run, setError, alert };
}

// Row actions for the caller's own live session: Perpanjang (once; the reason must differ from the purpose) and Akhiri.
export function SessionRowActions({ sessionId, extended }: { sessionId: string; extended: boolean }) {
  const { busy, run, alert } = useRun();
  const [asking, setAsking] = useState(false);
  return (
    <div className={s.actions}>
      {alert}
      {!extended && !asking && (
        <button type="button" className={s.plain} aria-disabled={busy} onClick={() => setAsking(true)}>Perpanjang</button>
      )}
      {asking && (
        <form
          method="post"
          className={s.fieldset}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            run("support-extend", { sessionId, reason: String(f.get("reason") ?? "").trim(), minutes: Number(f.get("minutes")) });
          }}
        >
          <div className={s.field}>
            <label className={s.label} htmlFor={`x-${sessionId}`}>Alasan perpanjangan</label>
            <input className={s.input} id={`x-${sessionId}`} name="reason" minLength={10} maxLength={500} placeholder="Tulis alasan perpanjangan" required />
          </div>
          <NativeSelect aria-label="Tambahan waktu" name="minutes" defaultValue="30">
            <option value="15">15 menit</option>
            <option value="30">30 menit</option>
            <option value="60">1 jam</option>
          </NativeSelect>
          <div className={s.actions}>
            <button type="button" className={s.plain} onClick={() => setAsking(false)}>Batal</button>
            <button type="submit" className={s.primary} aria-disabled={busy}>Perpanjang Sesi</button>
          </div>
        </form>
      )}
      <EndSessionButton sessionId={sessionId} busy={busy} run={run} />
    </div>
  );
}

function EndSessionButton({ sessionId, busy, run }: { sessionId: string; busy: boolean; run: (a: string, b: unknown) => Promise<void> }) {
  return (
    <ConfirmButton
      label="Akhiri Sesi"
      question="Akhiri sesi dukungan ini? Akses ke data klinik langsung ditutup."
      busy={busy}
      onConfirm={() => run("support-end", { sessionId })}
    />
  );
}

// The banner's Akhiri (ConsoleShell, UI-17).
export function BannerEnd({ sessionId }: { sessionId: string }) {
  const { busy, run, alert } = useRun();
  return (
    <>
      {alert}
      <EndSessionButton sessionId={sessionId} busy={busy} run={run} />
    </>
  );
}

// While the Owner has not answered: a ready text for the person who talks with the clinic. It is copied, never sent from here.
export function AskOwner({ clinic }: { clinic: string }) {
  return (
    <CopyText
      size="sm"
      name="pesan untuk Owner"
      label="Salin Pesan"
      text={`Halo, tim KlinikMu mengajukan sesi dukungan untuk ${clinic}. Mohon buka menu Akses KlinikMu di aplikasi, periksa tujuan dan data yang diminta, lalu setujui atau tolak. Sesi baru berjalan setelah disetujui dan semua data yang dibaca tercatat di halaman yang sama.`}
    />
  );
}
