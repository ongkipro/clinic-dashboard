"use client";
// After a sign-in with a recovery code (ACCOUNT-FLOWS C7): the old phone is probably gone, so the new one is installed now, before the codes
// run out. Asked once and never forced: who only left the phone at home goes on.
import { useState } from "react";
import { EnrolForm } from "./aktifkan-2fa/enrol-form";
import { EntryHead } from "./entry-frame";
import { goOn, type NextStep } from "./masuk/way";
import s from "./auth.module.css";

export function Renew({ base, home, next, cut }: { base?: string; home: string; next?: NextStep; /** left halfway: the old authenticator is off */ cut?: boolean }) {
  const [now, setNow] = useState(false);
  const [busy, setBusy] = useState(false);
  if (cut) return <EnrolForm base={base} home={home} next={next} title="Pasang autentikator baru" lead="Autentikator lama sudah tidak berlaku. Masukkan kata sandi untuk memasang yang baru." />;
  if (now) return <EnrolForm lost base={base} home={home} next={next} title="Pasang autentikator baru" lead="Masukkan kata sandi dan satu kode cadangan yang belum dipakai." />;
  return (
    <>
      <EntryHead title="Pasang autentikator baru?" lead="Kalau ponsel lama sudah tidak ada, pasang autentikator di ponsel baru sekarang, sebelum kode cadangan habis." />
      <div className={s.group}>
        <button type="button" className={s.primary} onClick={() => setNow(true)}>
          Pasang Sekarang
        </button>
        <button
          type="button"
          className={`${s.secondaryButton} ${s.stretch}`}
          aria-disabled={busy}
          onClick={() => {
            if (busy) return;
            setBusy(true);
            void goOn(next, home);
          }}
        >
          Nanti
        </button>
        <p className={s.help}>Ponsel lama ada lagi? Pilih Nanti. Autentikator lama tetap berlaku.</p>
      </div>
    </>
  );
}
