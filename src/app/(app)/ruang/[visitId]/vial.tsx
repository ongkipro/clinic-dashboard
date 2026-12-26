"use client";
// An opened vial marked "satu pasien" that another patient already had (STOCK-07): a warning before anything is used, and the doctor's reason
// that allows it. A tool is never shared. The notice never says whose vial it was.
import { TriangleAlert } from "lucide-react";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { VialNotice } from "../../../../modules/inventory/vials/vials";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { stay } from "../../pembelian/form-parts";
import { type RoomFormState, vialReasonAction } from "../actions";
import { CLINICAL_CONTROL } from "../labels";

const text = (v: VialNotice) => `${v.name}, batch ${v.batch_no}: `;

export function VialNotices({ ctx, vials }: { ctx: RenderedContext; vials: readonly VialNotice[] | null }) {
  if (vials === null) return <p role="status" className="m-0 text-sm text-warning">Riwayat kemasan bahan belum bisa dibaca. Periksa sendiri apakah vial atau alat sudah dipakai untuk pasien lain.</p>;
  if (vials.length === 0) return null;
  return (
    <section aria-label="Kemasan yang sudah dipakai pasien lain" className="grid min-w-0 gap-4 rounded-[var(--radius-group)] border border-warning/30 bg-warning-soft p-4">
      <h2 className="m-0 flex items-center gap-2 text-base font-semibold"><TriangleAlert aria-hidden="true" className="size-5 shrink-0 text-warning" />Sudah dipakai untuk pasien lain</h2>
      {vials.map((v) => (
        <div key={`${v.request_id}:${v.vial_id}`} className="grid min-w-0 gap-2">
          <p className="m-0 [overflow-wrap:anywhere]">
            {text(v)}{v.patient_use === "tool" ? "tidak boleh dipakai bersama. Pakai yang baru."
              : v.reason_given ? "dokter sudah menulis alasannya, jadi boleh dipakai." : "bertanda satu pasien. Pakai kemasan baru, atau dokter menulis alasannya sebelum hasil disimpan."}
          </p>
          {v.can_reason && <ReasonForm ctx={ctx} vial={v} />}
        </div>
      ))}
    </section>
  );
}

function ReasonForm({ ctx, vial }: { ctx: RenderedContext; vial: VialNotice }) {
  const [s, act] = useActionState<RoomFormState, FormData>(vialReasonAction, {});
  const n = s.n ?? 0;
  const [key, setKey] = useState(() => ({ n, id: crypto.randomUUID() }));
  if (key.n !== n) setKey({ n, id: crypto.randomUUID() });
  return (
    <form action={act} onReset={stay} aria-label={`Alasan memakai ${vial.name}`} className="grid min-w-0 max-w-[32em] justify-items-start gap-3">
      <ContextFields ctx={ctx} /><input type="hidden" name="key" value={key.id} /><input type="hidden" name="request" value={vial.request_id} /><input type="hidden" name="vial" value={vial.vial_id} />
      <Field label="Alasan medis" className="w-full">{(c) => <textarea {...c} name="reason" required minLength={3} maxLength={500} rows={2} placeholder="Tulis kenapa vial ini perlu dipakai lagi" className={FIELD_TEXTAREA} />}</Field>
      <SubmitButton variant="outline" className={CLINICAL_CONTROL}>Simpan Alasan</SubmitButton>
      <FormNotice answer={s} />
    </form>
  );
}
