"use client";
// Hapus Data Pemohon (ACCESS-14, 0228): the applicant asked for it, or 12 months passed since the last change. Two steps: the button opens the
// question, the second one clears. The database checks the role, the step-up and the state shown here, and logs it.
import { useState } from "react";
import { type DemoState, KEEP_MONTHS } from "../../../../modules/vendor/demo/labels";
import { post } from "../../_lib/post";
import s from "../../_lib/console.module.css";

export function ClearForm({ id, state, late }: { id: string; state: DemoState; late: boolean }) {
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <section className={s.section} aria-labelledby="pengajuan-hapus">
      <h2 id="pengajuan-hapus" className={s.sectionTitle}>
        Hapus Data Pemohon
      </h2>
      <p className={s.help}>
        {late ? `Sudah lewat ${KEEP_MONTHS} bulan sejak perubahan terakhir. Kabari pemohon, lalu hapus datanya.` : `Untuk pemohon yang meminta datanya dihapus. Kabari dulu orangnya. Selain itu, data disimpan ${KEEP_MONTHS} bulan.`}
      </p>
      {error && (
        <p className={s.alert} role="alert">
          {error}
        </p>
      )}
      {asked && <p role="status" className={s.boxText}>Nama, klinik, nomor, email, dan semua catatan dihapus. Ini tidak dapat dibatalkan.</p>}
      <div className={s.actions}>
        {asked && (
          <button type="button" className={s.plain} onClick={() => setAsked(false)}>
            Batal
          </button>
        )}
        <button
          type="button"
          className={asked ? s.primary : s.plain}
          aria-disabled={busy || undefined}
          onClick={async () => {
            if (busy) return;
            if (!asked) return setAsked(true);
            setBusy(true);
            setError(undefined);
            const r = await post("demo-application-clear", { id, expected: state });
            setBusy(false);
            if (!r.ok) return setError(r.message);
            window.location.reload();
          }}
        >
          {asked ? "Ya, Hapus Data" : "Hapus Data Pemohon"}
        </button>
      </div>
    </section>
  );
}
