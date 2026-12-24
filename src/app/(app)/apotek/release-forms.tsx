"use client";
// P03 (rulebook 23, 26, 27): the pharmacist takes off what the patient did not take, and lets a medicine go before it is paid. The doctor has the second one on the
// prescription (safety only).
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { useAnnounce } from "../../../components/ui/announcer";
import { Field } from "../../../components/ui/field";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSelect } from "../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../components/ui/form-sheet";
import { FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { type PharmacyFormState, releaseAction, settleDeclineAction } from "./actions";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
export function SettleDeclineForm({ ctx, dispensing, units, total, unit, prescribed }: { ctx: RenderedContext; dispensing: string; units: number; total: number; unit: string; prescribed: boolean }) {
  const [s, act] = useActionState<PharmacyFormState, FormData>(settleDeclineAction, {});
  const [tell, setTell] = useState(false);
  if (s.ok) return <FormNotice answer={s} />;
  const part = units < Math.ceil(total);
  return (
    <form action={act} key={`t${s.n ?? 0}`} aria-label="Tidak diambil pasien" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="dispensing" value={dispensing} />
      <p className="m-0 text-sm [overflow-wrap:anywhere]">{part ? `Pasien tidak mengambil ${units} ${unit}. Sisanya tetap diserahkan.` : "Pasien tidak mengambil item ini. Batalkan supaya tidak menunggu di apotek."}</p>
      {prescribed && (
        <label className="flex min-h-[var(--target)] min-w-0 items-center gap-3 text-sm">
          <input type="checkbox" name="tell" defaultChecked={tell} onChange={(e) => setTell(e.target.checked)} className="size-5 shrink-0 accent-primary" />
          <span className="min-w-0 [overflow-wrap:anywhere]">Beri tahu dokter penulis resep</span>
        </label>
      )}
      <FormNotice answer={s} />
      <SubmitButton variant="outline" className="justify-self-start" pendingLabel="Menyimpan…">{part ? "Kurangi Jumlahnya" : "Batalkan, Tidak Diambil"}</SubmitButton>
    </form>
  );
}

export type ReleaseCase = { value: string; label: string };
/** cases: the patient's complaints and incidents, day and grade only; empty for the doctor, and for a medicine that is already on a bill. */
export function ReleaseForm({ ctx, dispensing, name, cases }: { ctx: RenderedContext; dispensing: string; name: string; cases: ReleaseCase[] }) {
  const say = useAnnounce();
  const [s, act] = useActionState<PharmacyFormState, FormData>(async (p, f) => {
    const r = await releaseAction(p, f);
    if (r.ok) say(r.ok);
    return r;
  }, {});
  const [why, setWhy] = useState("safety");
  const [reason, setReason] = useState("");
  const safety = why === "safety";
  return (
    <FormSheet label="Serahkan Sebelum Dibayar" buttonLabel={`Serahkan sebelum dibayar: ${name}`} note={`${name}. Hanya bila pasien butuh obat ini sekarang${cases.length > 0 ? ", atau obatnya untuk menangani keluhan" : ""}.`} answer={s}>{(key, fresh) => (
      <form action={act} aria-label={`Serahkan sebelum dibayar: ${name}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="dispensing" value={dispensing} />
        {cases.length === 0 ? <input type="hidden" name="why" value="safety" /> : (
          <Field label="Sebab">{(c) => (
            <FormSelect {...c} name="why" value={why} onValueChange={setWhy}>
              <option value="safety">Keselamatan pasien (tetap ditagih)</option>
              {cases.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
            </FormSelect>
          )}</Field>
        )}
        <Field label="Alasan" optional={!safety} help={safety ? "Kasir tetap menagih obat ini. Yang belum dibayar menjadi piutang pasien." : "Obat ini gratis untuk pasien dan menjadi biaya klinik."}>{(c) => (
          <textarea {...c} name="reason" required={safety} minLength={3} maxLength={300} rows={2} defaultValue={reason} onChange={(e) => setReason(e.target.value)} placeholder="Tulis kenapa obat harus diberikan sekarang" className={FIELD_TEXTAREA} />
        )}</Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Izinkan" />
      </form>
    )}</FormSheet>
  );
}
