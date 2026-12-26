"use client";
// Error state of every console page (10 State Copy Patterns: message + "Coba Lagi"; UI-5). One boundary for the console instead
// of one copy per page, so a reader failure on any page (Onboarding, Tagihan, Keamanan …) never falls to the framework's English
// screen. Next 16 passes `retry` (stable since 16.3). The error itself is not shown. The console shell is rendered by each page (it
// needs the gate's user), so this panel is a full-screen state with a way back to Beranda.
import Link from "next/link";
import { FailureCode } from "../../components/ui/failure-code";
import { SentNote } from "../../components/ui/sent-note";
import { ScreenBrand } from "./_lib/screen-brand";
import s from "./_lib/console.module.css";

export default function VendorError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <ScreenBrand />
        <h1 className={s.title}>Halaman belum dapat ditampilkan</h1>
        <div className={s.box} role="alert">
          <SentNote className={s.boxText} />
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
