"use client";
// The tax on commission per person, with the payment of the whole sheet. The person fields are those of the commission payment page (0349).
import { ContextFields } from "../../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../../components/templates/form-page";
import { Field } from "../../../../../components/ui/field";
import { Key } from "../../../../../components/ui/form-key";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { FormSegmented } from "../../../../../components/ui/form-segmented";
import { typedAmount } from "../../../../../lib/form";
import type { TaxPerson } from "../../../../../modules/commission/commission";
import type { TaxRule } from "../../../../../modules/commission/tax";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import { useTyped } from "../../../keluhan/typed";
import { ConfirmSubmit } from "../../../kasir/confirm";
import { Person } from "../../../komisi/batch/[id]/bayar/form";
import { rp } from "../../../komisi/labels";
import { payAction, type PayState } from "../actions";

export function TaxedPayForm({ ctx, sheet, period, people, rule, total }: { ctx: RenderedContext; sheet: string; period: string; people: TaxPerson[]; rule: TaxRule | null; total: number }) {
  const { s, act, pending, typed, sent } = useTyped<PayState>(payAction);
  const values = Object.fromEntries([...(sent?.entries() ?? [])].filter((e): e is [string, string] => typeof e[1] === "string"));
  const ask = (f: FormData) => {
    const all = people.map((p) => String(f.get(`tax_${p.staff_id}`) ?? "").trim());
    if (all.some((t) => !t)) return null; // the answer says what is missing
    const tax = all.reduce((a, t) => a + typedAmount(t), 0);
    return `Tandai dibayar lewat ${f.get("method") === "cash" ? "tunai dari kas kecil" : "transfer"}? Rekap ${rp(total)}, pajak komisi ${rp(tax)}, uang keluar ${rp(total - tax)}. Status dibayar tidak dapat dibatalkan.`;
  };
  return (
    <form action={act} key={`t${s.n ?? 0}`} aria-label="Catat pembayaran dan pajak" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="sheet" value={sheet} /><input type="hidden" name="period" value={period} />
      <FormSection title="Pajak atas komisi" description="Usulan pajak hanya untuk yang bukan pegawai. Periksa setiap angka, ubah bila perlu. Isi 0 bila tidak ada pajak."
        foot={<><FormNotice answer={s} /><FormFoot note="Pajak yang dipotong dicatat sebagai utang pajak sampai Anda menyetorkannya."><ConfirmSubmit label="Tandai Dibayar" variant="default" pending={pending} ask={ask} /></FormFoot></>}>
        <Field label="Cara bayar">{(c) => <FormSegmented {...c} name="method" defaultValue={typed("method", "transfer")} options={[{ value: "transfer", label: "Transfer" }, { value: "cash", label: "Tunai dari Kas Kecil" }]} />}</Field>
        {people.map((p) => <Person key={p.staff_id} p={p} rule={rule} values={values} />)}
      </FormSection>
    </form>
  );
}
