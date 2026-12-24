"use client";
// Jual Cepat ▸ Resep menunggu tagihan (P17, rulebook 144): the rest or a repeat of a prescription the pharmacist checked and asked the bill for. One bill per
// patient; it opens after. The cashier sees the medicine and its price, never why the patient takes it.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { WorkRow } from "../../../components/templates/rows";
import { RowList } from "../../../components/templates/templates";
import { FormNotice } from "../../../components/ui/form-notice";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { WaitingPickup } from "../../../modules/pharmacy/pickups";
import type { KasirFormState } from "./actions";
import { rp } from "./labels";
import { billPickupsAction } from "./pickup-actions";

function BillForm({ ctx, rows }: { ctx: RenderedContext; rows: WaitingPickup[] }) {
  const [s, act] = useActionState<KasirFormState, FormData>(billPickupsAction, {});
  return (
    <form action={act} key={`k${s.n ?? 0}`} aria-label={`Buat tagihan resep ${rows[0].patient}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key />
      {rows.map((r) => <input key={r.id} type="hidden" name="pickup" value={r.id} />)}
      <FormNotice answer={s} />
      <SubmitButton variant="outline" className="justify-self-start" pendingLabel="Membuat…">Buat Tagihan</SubmitButton>
    </form>
  );
}
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

export function WaitingPickups({ ctx, rows }: { ctx: RenderedContext; rows: WaitingPickup[] }) {
  const patients = [...new Set(rows.map((r) => r.patient_id))].map((p) => rows.filter((r) => r.patient_id === p));
  return (
    <RowList label="Resep menunggu tagihan">
      {patients.map((g) => {
        const priced = g.every((r) => r.price !== null);
        return <WorkRow key={g[0].patient_id} person name={g[0].patient} detail={`${g[0].mrn} · ${g.map((r) => `${r.name}, ${r.quantity} (${r.kind === "repeat" ? "ulang resep" : "sisa resep"})`).join("; ")} · ${priced ? rp(g.reduce((n, r) => n + r.price! * r.quantity, 0)) : "Harga belum diisi di Katalog & Harga"}`}
          next={priced ? <BillForm ctx={ctx} rows={g} /> : undefined} />;
      })}
    </RowList>
  );
}
