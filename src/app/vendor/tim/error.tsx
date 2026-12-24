"use client";
// Error state of Tim Vendor (10 State Copy Patterns: message + "Coba Lagi").
import { ScreenBrand } from "../_lib/screen-brand";
import s from "../_lib/console.module.css";

export default function TimError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <ScreenBrand />
        <h1 className={s.title}>Tim Vendor</h1>
        <div className={s.box} role="alert">
          <p className={s.boxText}>Tim Vendor belum dapat ditampilkan.</p>
          <button type="button" className={s.retry} onClick={retry}>
            Coba Lagi
          </button>
        </div>
      </div>
    </main>
  );
}
