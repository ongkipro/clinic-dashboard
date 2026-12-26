// The enrolment page opened again after the authenticator was switched on, for example by a reload at the recovery codes: there is nothing to
// install any more, and the codes are shown once only, so the ways on are the app and new codes.
import { EntryHead } from "../entry-frame";
import s from "../auth.module.css";

export function AlreadyOn({ home, security }: { home: string; security: string }) {
  return (
    <>
      <EntryHead title="Autentikator sudah aktif" lead="Kode cadangan belum sempat disimpan? Buat yang baru di Profil & Keamanan dengan kata sandi dan kode dari aplikasi autentikator." />
      <div className={s.group}>
        <a className={s.primary} href={home}>
          Lanjut
        </a>
        <a className={`${s.secondaryButton} ${s.stretch}`} href={security}>
          Buat Kode Cadangan Baru
        </a>
      </div>
    </>
  );
}
