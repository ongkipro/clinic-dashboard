"use client";
// Ubah Status of one demo application (HYG-AUDIT-94): a new state and/or a note. The form sends the state it showed as `expected`,
// so a change someone else made in between is refused (stale_state) instead of overwritten; the database checks the role, the
// 10-minute step-up and the note again, and logs every outcome (vendor_console_demo_application_set).
import { useState } from "react";
import { NativeSelect } from "../../../../components/ui/native-select";
import { DEMO_STATES, STATE_LABEL, type DemoState } from "../../../../modules/vendor/demo/labels";
import { post } from "../../_lib/post";
import s from "../../_lib/console.module.css";

export function StateForm({ id, state }: { id: string; state: DemoState }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <section className={s.section} aria-labelledby="pengajuan-ubah">
      <h2 id="pengajuan-ubah" className={s.sectionTitle}>
        Ubah Status
      </h2>
      <form
        method="post"
        className={s.fieldset}
        aria-labelledby="pengajuan-ubah"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          const f = new FormData(e.currentTarget);
          const to = String(f.get("state") ?? "");
          const note = String(f.get("note") ?? "").trim();
          if (to === state && !note) return setError("Pilih status lain, atau tulis catatan tindak lanjut.");
          setBusy(true);
          setError(undefined);
          const r = await post("demo-application-set", { id, state: to, expected: state, note });
          setBusy(false);
          if (!r.ok) return setError(r.message);
          window.location.reload();
        }}
      >
        {error && (
          <p className={s.alert} role="alert">
            {error}
          </p>
        )}
        <div className={s.field}>
          <label className={s.label} htmlFor="pengajuan-status">
            Status
          </label>
          <NativeSelect id="pengajuan-status" name="state" defaultValue={state}>
            {DEMO_STATES.map((x) => (
              <option key={x} value={x}>
                {STATE_LABEL[x]}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor="pengajuan-catatan">
            Catatan
          </label>
          <textarea className={s.input} id="pengajuan-catatan" name="note" rows={3} maxLength={1000} placeholder="Tulis catatan tindak lanjut" aria-describedby="pengajuan-catatan-bantuan" />
          <p className={s.help} id="pengajuan-catatan-bantuan">
            Wajib bila status tidak berubah, paling banyak 1.000 huruf. Tercatat di riwayat pengajuan.
          </p>
        </div>
        <div className={s.actions}>
          <button type="submit" className={s.primary} aria-disabled={busy || undefined}>
            Simpan
          </button>
        </div>
      </form>
    </section>
  );
}
