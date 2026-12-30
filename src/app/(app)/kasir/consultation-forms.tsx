"use client";
// Consultation fee forms alone, so Kasir's queue page doesn't bundle the payment, counter, void and package forms of forms.tsx.
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { useAnnounce } from "../../../components/ui/announcer";
import { Button } from "../../../components/ui/button";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormCombobox } from "../../../components/ui/form-select";
import type { RenderedContext } from "../../../modules/org/context/context";
import { chargeConsultationAction, exemptConsultationAction, type KasirFormState } from "./actions";
import { day } from "./labels";

const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const field = "grid min-w-0 content-start gap-2";

// E1-08 Biaya Konsultasi: Tagih Konsultasi (then the ordinary Terima on the returned tagihan) or Bebaskan with a valid free control or an
// unused kontrol_gratis complaint (PR-43, B-02; waiver=complaint with the complaint id — HYG-AUDIT-39 W7).
export function ConsultationForms({ ctx, visit, controls, complaints = [], tz }: {
  tz: string;
  ctx: RenderedContext; visit: string; controls: { id: string; item: string; control_date: string }[]; complaints?: { id: string; resolved_at: string }[];
}) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(chargeConsultationAction, {});
  const announce = useAnnounce(); // the row leaves the list with a waiver, so the answer is said above the lists
  const [es, eact, epending] = useActionState<KasirFormState, FormData>(async (prev, f) => {
    const r = await exemptConsultationAction(prev, f);
    if (r.ok) announce(r.ok);
    return r;
  }, {});
  const options = [
    ...controls.map((c) => ({ value: `control:${c.id}`, label: `Kontrol gratis · ${c.item} · ${c.control_date}` })),
    ...complaints.map((c) => ({ value: `complaint:${c.id}`, label: `Keluhan kontrol gratis · selesai ${day(c.resolved_at, tz)}` })),
  ];
  const [picked, setBasis] = useState("");
  const basis = options.some((o) => o.value === picked) ? picked : options[0]?.value ?? ""; // a reason that left the list is not sent
  const [waiver, ref] = basis.split(":");
  const id = useId();
  if (es.ok) return <FormNotice answer={es} />;
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        {options.length === 0 && <p className={`${hint} flex-[1_1_16rem] self-center`}>Tidak ada kontrol gratis atau keluhan kontrol gratis yang berlaku untuk pasien ini.</p>}
        <form action={act} key={`q${s.n ?? 0}`} aria-label="Tagih biaya konsultasi">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
          <Button type="submit" variant="outline" aria-disabled={pending}>Tagih Konsultasi</Button>
        </form>
        {options.length > 0 && (
          <form action={eact} key={`e${es.n ?? 0}`} aria-label="Bebaskan biaya konsultasi" className="flex min-w-0 flex-wrap items-end gap-2">
            <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
            <input type="hidden" name="waiver" value={waiver ?? ""} /><input type="hidden" name="ref" value={ref ?? ""} />
            <label htmlFor={`${id}-k`} className={field}>
              <span className="text-xs text-muted-foreground">Alasan dibebaskan</span>
              <FormCombobox id={`${id}-k`} value={basis} onChange={(e) => setBasis(e.target.value)} searchPlaceholder="Cari kontrol atau keluhan…">
                {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </FormCombobox>
            </label>
            <Button type="submit" variant="ghost" aria-disabled={epending}>Bebaskan</Button>
          </form>
        )}
      </div>
      <FormNotice answer={s} /><FormNotice answer={es} />
    </div>
  );
}
