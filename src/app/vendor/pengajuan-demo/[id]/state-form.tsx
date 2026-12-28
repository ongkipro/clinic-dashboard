"use client";
// Ubah Status of one demo application (HYG-AUDIT-94): a new state and/or a note. The form sends the state it showed as `expected`,
// so a change someone else made in between is refused (stale_state) instead of overwritten; the database checks the role, the
// 10-minute step-up and the note again, and logs every outcome (vendor_console_demo_application_set).
import { useState } from "react";
import { NativeSelect } from "../../../../components/ui/native-select";
import { DEMO_STATES, STATE_LABEL, type DemoState } from "../../../../modules/vendor/demo/labels";
import { usePostHere } from "../../_lib/use-post";
import s from "../../_lib/console.module.css";

/** `quiet`: another button of the page is the filled one. */
export function StateForm({ id, state, quiet = false }: { id: string; state: DemoState; quiet?: boolean }) {
  const { busy, run, refresh, setError, alert } = usePostHere();
  const [seen, setSeen] = useState(state); // as in FollowForm: shown or saved here, never changed by a refresh
  const [saved, setSaved] = useState(false);
  return (
    <section className={s.section} aria-labelledby="pengajuan-ubah">
      <h2 id="pengajuan-ubah" className={s.sectionTitle}>
        Ubah status
      </h2>
      <form
        method="post"
        className={s.fieldset}
        aria-labelledby="pengajuan-ubah"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          const form = e.currentTarget;
          const f = new FormData(form);
          const to = String(f.get("state") ?? "") as DemoState;
          const note = String(f.get("note") ?? "").trim();
          setSaved(false);
          if (to === seen && !note) return setError("Pilih status lain, atau tulis catatan tindak lanjut.");
          run("demo-application-set", { id, state: to, expected: seen, note }, () => {
            setSeen(to);
            setSaved(true);
            const field = form.elements.namedItem("note") as HTMLTextAreaElement;
            if (field.value.trim() === note) field.value = ""; // written into the history; what was typed meanwhile stays
            refresh();
          });
        }}
      >
        {alert}
        {saved && <p className={s.notice} role="status">Status dan catatan disimpan.</p>}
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
          <button type="submit" className={quiet ? s.plain : s.primary} aria-disabled={busy || undefined}>
            Simpan
          </button>
        </div>
      </form>
    </section>
  );
}
