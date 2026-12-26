"use client";
// Error state of Tim (10 State Copy Patterns: message + "Coba Lagi").
import { FailureCode } from "../../../components/ui/failure-code";
import { ScreenBrand } from "../_lib/screen-brand";
import s from "../_lib/console.module.css";

export default function TimError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <ScreenBrand />
        <h1 className={s.title}>Tim</h1>
        <div className={s.box} role="alert">
          <p className={s.boxText}>Daftar tim belum bisa dimuat.</p>
          <button type="button" className={s.retry} onClick={retry}>
            Coba Lagi
          </button>
        </div>
        <FailureCode error={error} />
      </div>
    </main>
  );
}
