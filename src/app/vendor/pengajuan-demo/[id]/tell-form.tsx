"use client";
// Kabari Pemohon (0334): the message to copy before the daily clearing (3x24 hours, PP 33/2026 Pasal 87) or after it, and the record that it was sent.
// Nothing is sent from here. The database checks the role, the step-up and the state shown here, and logs it.
import { useState } from "react";
import { FormFoot, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { NativeSelect } from "../../../../components/ui/native-select";
import { ReadyText } from "../../../../components/ui/ready-text";
import { type DemoState, TOLD_CHANNEL } from "../../../../modules/vendor/demo/labels";
import { usePostHere } from "../../_lib/use-post";

export function TellForm({ id, state, phase, text, phone }: { id: string; state: DemoState; phase: "before" | "after"; text: string; phone: string }) {
  const [channel, setChannel] = useState("whatsapp");
  const { busy, run, refresh, alert } = usePostHere(); // a note being written in Ubah status stays
  const before = phase === "before";
  return (
    <FormSection
      id="pengajuan-kabari"
      title={before ? "Kabari sebelum dihapus" : "Kabari bahwa datanya sudah dihapus"}
      description={before ? "Masa simpannya sudah lewat. Datanya dihapus sendiri setelah orangnya dikabari 3 x 24 jam." : "Nomornya disimpan hanya untuk pesan ini, paling lama 14 hari. Setelah dicatat, nomornya dihapus."}
      stacked
    >
      <ReadyText name="Pesan untuk pemohon" text={text} phone={phone} />
      {alert}
      <form method="post" className="grid min-w-0 gap-4" onSubmit={(e) => {
        e.preventDefault();
        run("demo-application-told", { id, phase, channel, expected: state }, refresh);
      }}>
        <Field id="pengajuan-kabar" label="Dikabari lewat">
          {(c) => (
            <NativeSelect {...c} value={channel} onChange={(e) => setChannel(e.target.value)}>
              {Object.entries(TOLD_CHANNEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </NativeSelect>
          )}
        </Field>
        <FormFoot><Button type="submit" aria-disabled={busy || undefined}>Catat</Button></FormFoot>
      </form>
    </FormSection>
  );
}
