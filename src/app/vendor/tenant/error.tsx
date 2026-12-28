"use client";
// Error state of Konsol Vendor › Tenant (10 State Copy Patterns: message + "Coba Lagi").
// Next 16 passes `retry` (stable since 16.3). The error itself is not shown.
import Link from "next/link";
import { FailureCode } from "../../../components/ui/failure-code";
import { ScreenBrand } from "../_lib/screen-brand";
import s from "../_lib/console.module.css";

export default function TenantError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <ScreenBrand />
        <h1 className={s.title}>Klinik</h1>
        <div className={s.box} role="alert">
          <p className={s.boxText}>Daftar klinik belum bisa dimuat.</p>
          <div className={s.actions}>
            <button type="button" className={s.retry} onClick={retry}>
              Coba Lagi
            </button>
            <Link prefetch={false} className={s.plain} href="/vendor">
              Buka Beranda
            </Link>
          </div>
        </div>
        <FailureCode error={error} />
      </div>
    </main>
  );
}
