"use client";
// Error state of Konsol Vendor › Kesehatan Sistem (10 State Copy Patterns: message + "Coba Lagi"). The error itself is not shown.
import { FailureCode } from "../../../components/ui/failure-code";
import { ScreenBrand } from "../_lib/screen-brand";
import s from "../_lib/console.module.css";

export default function KesehatanError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <ScreenBrand />
        <h1 className={s.title}>Kesehatan Sistem</h1>
        <div className={s.box} role="alert">
          <p className={s.boxText}>Data kesehatan belum dapat dimuat.</p>
          <button type="button" className={s.retry} onClick={retry}>Coba Lagi</button>
        </div>
        <FailureCode error={error} />
      </div>
    </main>
  );
}
