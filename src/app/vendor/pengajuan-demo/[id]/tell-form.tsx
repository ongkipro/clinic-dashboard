"use client";
// Kabari Pemohon (0334): the message to copy before the daily clearing (3x24 hours, PP 33/2026 Pasal 87) or after it, and the record that it was sent.
// Nothing is sent from here. The database checks the role, the step-up and the state shown here, and logs it.
import { useState } from "react";
import { NativeSelect } from "../../../../components/ui/native-select";
import { ReadyText } from "../../../../components/ui/ready-text";
import { type DemoState, TOLD_CHANNEL } from "../../../../modules/vendor/demo/labels";
import { post } from "../../_lib/post";
import s from "../../_lib/console.module.css";

export function TellForm({ id, state, phase, text, phone }: { id: string; state: DemoState; phase: "before" | "after"; text: string; phone: string }) {
  const [channel, setChannel] = useState("whatsapp");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const before = phase === "before";
  return (
    <section className={s.section} aria-labelledby="pengajuan-kabari">
      <h2 id="pengajuan-kabari" className={s.sectionTitle}>{before ? "Kabari sebelum dihapus" : "Kabari bahwa datanya sudah dihapus"}</h2>
      <p className={s.help}>
        {before ? "Masa simpannya sudah lewat. Datanya dihapus sendiri setelah orangnya dikabari 3 x 24 jam." : "Nomornya disimpan hanya untuk pesan ini, paling lama 14 hari. Setelah dicatat, nomornya dihapus."}
      </p>
      <ReadyText name="Pesan untuk pemohon" text={text} phone={phone} />
      {error && <p className={s.alert} role="alert">{error}</p>}
      <form method="post" className="grid min-w-0 gap-3" onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError(undefined);
        const r = await post("demo-application-told", { id, phase, channel, expected: state });
        setBusy(false);
        if (!r.ok) return setError(r.message);
        window.location.reload();
      }}>
        <div className={s.field}>
          <label className={s.label} htmlFor="pengajuan-kabar">Dikabari lewat</label>
          <NativeSelect id="pengajuan-kabar" value={channel} onChange={(e) => setChannel(e.target.value)}>
            {Object.entries(TOLD_CHANNEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </NativeSelect>
        </div>
        <div className={s.actions}><button type="submit" className={s.primary} aria-disabled={busy || undefined}>Catat</button></div>
      </form>
    </section>
  );
}
