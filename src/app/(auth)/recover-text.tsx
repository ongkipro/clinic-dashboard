// What a recovery link does, said before the new password is typed (both hosts).
import { EntrySteps } from "./entry-frame";
import s from "./auth.module.css";

const STEPS = ["Kata sandi baru", "Masuk", "Autentikator baru"] as const;

export function RecoverText({ name, place, email }: { name: string; place: string; email?: string }) {
  return (
    <>
      <EntrySteps steps={STEPS} at={0} />
      <p className={s.lead}>
        <strong>{name}</strong>, buat kata sandi baru untuk akun Anda di {place}.
      </p>
      <p className={s.help}>Setelah disimpan, autentikator dan kode cadangan yang lama tidak berlaku, dan semua perangkat yang masih masuk akan keluar.</p>
      {email && <p className={s.help}>Setelah ini Anda masuk dengan email {email}.</p>}
    </>
  );
}
