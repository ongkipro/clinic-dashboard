"use client";
// Ubah Status of one demo application (HYG-AUDIT-94): a new state and/or a note. The form sends the state it showed as `expected`,
// so a change someone else made in between is refused (stale_state) instead of overwritten; the database checks the role, the
// 10-minute step-up and the note again, and logs every outcome (vendor_console_demo_application_set). Folded as FollowForm.
import { useState } from "react";
import { FormFoot, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { Disclosure } from "../../../../components/ui/disclosure";
import { NativeSelect } from "../../../../components/ui/native-select";
import { Notice } from "../../../../components/ui/notice";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { Textarea } from "../../../../components/ui/textarea";
import { DEMO_STATES, STATE_LABEL, STATE_TONE, type DemoState } from "../../../../modules/vendor/demo/labels";
import { usePostHere } from "../../_lib/use-post";

/** `quiet`: another button of the page is the filled one. */
export function StateForm({ id, state, quiet = false }: { id: string; state: DemoState; quiet?: boolean }) {
  const { busy, run, refresh, setError, alert } = usePostHere();
  const [seen, setSeen] = useState(state); // as in FollowForm: shown or saved here, never changed by a refresh
  const [saved, setSaved] = useState("");
  return (
    <FormSection id="pengajuan-ubah" title="Ubah status" action={<StatusBadge tone={STATE_TONE[state]}>{STATE_LABEL[state]}</StatusBadge>}>
      <Disclosure summary="Ganti Status atau Tulis Catatan">
        <form
          method="post"
          className="grid min-w-0 gap-4 pt-3"
          aria-label="Ubah status"
          onChange={() => setSaved("")}
          onSubmit={(e) => {
            e.preventDefault();
            if (busy) return;
            const form = e.currentTarget;
            const f = new FormData(form);
            const to = String(f.get("state") ?? "") as DemoState;
            const note = String(f.get("note") ?? "").trim();
            setSaved("");
            if (to === seen && !note) return setError("Pilih status lain, atau tulis catatan tindak lanjut.");
            run("demo-application-set", { id, state: to, expected: seen, note }, () => {
              setSeen(to);
              setSaved(to === seen ? "Catatan disimpan." : note ? "Status dan catatan disimpan." : "Status disimpan.");
              const field = form.elements.namedItem("note") as HTMLTextAreaElement;
              if (field.value.trim() === note) field.value = ""; // written into the history; what was typed meanwhile stays
              refresh();
            });
          }}
        >
          {alert}
          {saved && <Notice tone="success">{saved}</Notice>}
          <Field id="pengajuan-status" label="Status">
            {(c) => (
              <NativeSelect {...c} name="state" defaultValue={state}>
                {DEMO_STATES.map((x) => <option key={x} value={x}>{STATE_LABEL[x]}</option>)}
              </NativeSelect>
            )}
          </Field>
          <Field id="pengajuan-catatan" label="Catatan" help="Wajib bila status tidak berubah, paling banyak 1.000 huruf. Tercatat di riwayat pengajuan.">
            {(c) => <Textarea {...c} name="note" rows={3} maxLength={1000} placeholder="Tulis catatan tindak lanjut" />}
          </Field>
          <FormFoot><Button type="submit" variant={quiet ? "outline" : "default"} aria-disabled={busy || undefined}>Simpan</Button></FormFoot>
        </form>
      </Disclosure>
    </FormSection>
  );
}
