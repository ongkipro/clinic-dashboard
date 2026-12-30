"use client";
// Tax per person with the payment (0278). For somebody who is not an employee the app proposes the amount and shows how it was counted (0349, T1): the rates of
// PPh 21 on half of the month's gross. Finance confirms or changes it. For an employee the payroll person knows the amount. 0 is an answer, empty is not.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../../../components/templates/form-page";
import { Field } from "../../../../../../components/ui/field";
import { FormInput } from "../../../../../../components/ui/form-input";
import { FormNotice } from "../../../../../../components/ui/form-notice";
import { FormSegmented } from "../../../../../../components/ui/form-segmented";
import { Key } from "../../../../../../components/ui/form-key";
import type { TaxPerson } from "../../../../../../modules/commission/commission";
import { EMPLOYMENT } from "../../../../../../modules/commission/kinds";
import { proposedTax, type TaxRule } from "../../../../../../modules/commission/tax";
import type { RenderedContext } from "../../../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../../../kasir/confirm";
import { type KomisiState, markPaidAction } from "../../../actions";
import { rp } from "../../../labels";
import { typedAmount } from "../../../../../../lib/form";

const whole = (n: number) => new Intl.NumberFormat("id-ID").format(n);

/** Why no amount is proposed, or null when one is. */
export function noProposal(p: TaxPerson, rule: TaxRule | null): string | null {
  if (p.employment === "independent") return rule ? null : "Tarif untuk bulan ini belum ada di aplikasi. Isi pajaknya sendiri.";
  if (p.employment === "company") return "Dibayar lewat PT atau CV miliknya, jadi di luar PPh 21. Isi 0.";
  if (p.employment === null) return "Status kerjanya belum dicatat di halaman Staf, jadi aplikasi tidak mengusulkan angka.";
  return "Komisi digabung dengan gaji bulan itu. Minta angkanya dari penghitung gaji.";
}

/** The tax somebody wrote before a refusal, or null when it was the proposal of that moment: then it goes on following the amount above it. */
export function writtenTax(p: TaxPerson, rule: TaxRule | null, values: Record<string, string>): string | null {
  const tax = values[`tax_${p.staff_id}`], base = values[`base_${p.staff_id}`];
  if (tax === undefined || (rule && noProposal(p, rule) === null && base !== undefined && tax.trim() !== ""
    && typedAmount(tax) === proposedTax(Math.max(typedAmount(base), p.earned), p.gross_before, rule))) return null;
  return tax;
}

export function Person({ p, rule, values }: { p: TaxPerson; rule: TaxRule | null; values: Record<string, string> }) {
  const [base, setBase] = useState(values[`base_${p.staff_id}`] ?? whole(p.earned));
  const [typed, setTyped] = useState<string | null>(() => writtenTax(p, rule, values)); // null: the proposal stands
  const why = noProposal(p, rule);
  const gross = Math.max(typedAmount(base), p.earned);
  const proposed = why === null && rule ? proposedTax(gross, p.gross_before, rule) : null;
  const over = proposed !== null && proposed > p.net;
  const half = rule ? Math.floor(((p.gross_before + gross) * rule.base_percent) / 100) : 0;
  return (
    <fieldset className="m-0 grid min-w-0 gap-3 border-0 border-t border-border p-0 pt-4 first-of-type:border-t-0 first-of-type:pt-0">
      <legend className="float-left m-0 w-full p-0 text-sm font-semibold text-foreground">{p.staff}</legend>
      <p className="m-0 text-sm text-muted-foreground">{`${p.employment ? EMPLOYMENT[p.employment] : "Status kerja belum dicatat"} · Uang yang dibayar ${rp(p.net)}`}</p>
      {why === null && (
        <Field label="Jasa dokter yang dibayar pasien (Rp)" help={`Mulai dari komisinya, ${rp(p.earned)}. Naikkan bila ini dokter mitra dan pasien membayar lebih besar untuk jasanya.`}>
          {(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name={`base_${p.staff_id}`} value={base} onChange={(e) => setBase(e.target.value)} className="tabular-nums" />}
        </Field>
      )}
      <Field label={`Pajak ${p.staff} (Rp)`} help={why ?? `Usulan ${rp(proposed ?? 0)}: ${rule!.base_percent}% dari ${p.gross_before > 0 ? `${rp(p.gross_before + gross)} yang dibayar bulan ini` : rp(gross)} adalah ${rp(half)}, dikali tarif${p.gross_before > 0 ? ", dikurangi hitungan pembayaran sebelumnya" : ""}.`}>
        {(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name={`tax_${p.staff_id}`} value={typed ?? (proposed === null || over ? "" : whole(proposed))} onChange={(e) => setTyped(e.target.value)} placeholder="Contoh: 300.000" className="tabular-nums" />}
      </Field>
      {over && (
        <p role="status" className="m-0 text-sm text-[var(--status-warning-foreground)]">
          {`Usulan pajak ${rp(proposed!)} lebih besar dari uang yang dibayar, karena sebagian komisi dipakai membayar utang lama. Isi paling banyak ${rp(p.net)}, tandai dibayar, lalu catat sisanya di Koreksi Pajak setelah orang ini mengembalikannya.`}
        </p>
      )}
    </fieldset>
  );
}

export function TaxedPaymentForm({ ctx, batch, people, rule }: { ctx: RenderedContext; batch: string; people: TaxPerson[]; rule: TaxRule | null }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(markPaidAction, {});
  const v = s.values ?? {};
  const total = people.reduce((a, p) => a + p.net, 0);
  const ask = (f: FormData) => {
    const typed = people.map((p) => String(f.get(`tax_${p.staff_id}`) ?? "").trim());
    if (typed.some((t) => !t)) return null; // the answer says what is missing
    const tax = typed.reduce((a, t) => a + typedAmount(t), 0);
    return `Tandai dibayar lewat ${f.get("method") === "cash" ? "tunai dari kas kecil" : "transfer"}? Komisi ${rp(total)}, pajak dipotong ${rp(tax)}, uang keluar ${rp(total - tax)}. Status dibayar tidak dapat dibatalkan.`;
  };
  return (
    <form action={act} key={`t${s.n ?? 0}`} aria-label="Catat pembayaran dan pajak" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="batch" value={batch} />
      <FormSection title={`Komisi ${rp(total)} sebelum pajak`} description="Usulan pajak hanya untuk yang bukan pegawai. Periksa setiap angka, ubah bila perlu. Isi 0 bila tidak ada pajak."
        foot={<><FormNotice answer={s} /><FormFoot note="Pajak yang dipotong dicatat sebagai utang pajak sampai Anda menyetorkannya."><ConfirmSubmit label="Tandai Dibayar" variant="default" pending={pending} ask={ask} /></FormFoot></>}>
        <Field label="Cara bayar">{(c) => <FormSegmented {...c} name="method" defaultValue={v.method ?? "transfer"} options={[{ value: "transfer", label: "Transfer" }, { value: "cash", label: "Tunai dari Kas Kecil" }]} />}</Field>
        {people.map((p) => <Person key={p.staff_id} p={p} rule={rule} values={v} />)}
      </FormSection>
    </form>
  );
}
