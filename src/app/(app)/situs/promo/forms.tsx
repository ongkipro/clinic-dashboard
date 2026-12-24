"use client";
// Client forms for Kode Promo & Voucher (/situs/promo; PR-77, UX-50; T-123).
import Link from "next/link";
import { useActionState, useId, useRef, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormColumns, FormFoot, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { useTrackUnsaved } from "../../../../components/ui/unsaved";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { PromoItem } from "../../../../modules/promo/offers";
import type { PayWith } from "../../../../modules/promo/terms";
import { createPromoAction, type PromoActionState, quotaPromoAction, togglePromoAction, versionPromoAction } from "./actions";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";

// A plain checkbox list: the existing select primitives take one value, a promo takes several items and branches.
// The card around it shows the name and the hint; the legend is for a screen reader.
type Option = { id: string; label: string };
// groups: the same list in named parts (the items: treatments, products, packages); an empty part is not shown.
function CheckList({ legend, name, groups, checked = [] }: { legend: string; name: string; groups: { label?: string; options: Option[] }[]; checked?: string[] }) {
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="sr-only">{legend}</legend>
      <div className="grid max-h-72 min-w-0 auto-rows-max grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-3 overflow-y-auto rounded-lg border border-border bg-background px-3 py-1">
        {groups.filter((g) => g.options.length > 0).flatMap((g) => [
          ...(g.label ? [<p key={g.label} className="col-span-full m-0 pt-2 text-xs font-medium text-muted-foreground">{g.label}</p>] : []),
          ...g.options.map((o) => (
          <label key={o.id} className="flex min-h-[var(--target)] min-w-0 items-center gap-2.5 py-1 text-sm">
            <input type="checkbox" name={name} value={o.id} defaultChecked={checked.includes(o.id)} className="size-4 shrink-0 accent-[var(--tint)]" />
            <span className="[overflow-wrap:anywhere]">{o.label}</span>
          </label>
          )),
        ])}
      </div>
    </fieldset>
  );
}

const thousands = (n: number) => new Intl.NumberFormat("id-ID").format(n);

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="idempotencyKey" value={k} />;
}

// The current terms an Ubah Syarat form starts from (the newest version).
export type PromoDefaults = {
  promoId: string; code: string; validFrom: string; validTo: string; discountKind: "percent" | "rupiah"; discountValue: number;
  itemIds: string[]; branchIds: string[]; perPatientLimit: number | null; maxDiscount: number | null;
  minSpend: number | null; payMethod: PayWith | null; payBank: string | null; birthdayMonth: boolean;
};
const KINDS = [["service", "Layanan"], ["product", "Produk"], ["package", "Paket"]] as const;

export function CreatePromoForm({
  ctx,
  items,
  branches,
  edit,
}: {
  ctx: RenderedContext;
  items: PromoItem[];
  branches: { id: string; name: string }[];
  edit?: PromoDefaults;
}) {
  // The idempotency key is a per-mount UUID (Key), remounted when the answer moves n: every known answer moves it, an unknown
  // outcome keeps it so the retry replays (HYG-AUDIT-22; useId gave the same key on every page load). A saved code resets the form.
  // With `edit` the same fields post Ubah Syarat (a new version of the code's terms; HYG-AUDIT-48), starting from the current terms.
  const [state, action] = useActionState<PromoActionState, FormData>(edit ? versionPromoAction : createPromoAction, {});
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  useTrackUnsaved("situs-promo", form, state);
  // React resets the form after every answer; the fields come back from the answer's values (refusal or unknown outcome) — review L3.
  const base: Record<string, string | undefined> = edit
    ? { validFrom: edit.validFrom.slice(0, 10), validTo: edit.validTo.slice(0, 10), discountKind: edit.discountKind, discountValue: String(edit.discountValue),
        perPatientLimit: edit.perPatientLimit ? String(edit.perPatientLimit) : undefined, maxDiscount: edit.maxDiscount ? thousands(edit.maxDiscount) : undefined,
        minSpend: edit.minSpend ? thousands(edit.minSpend) : undefined, payMethod: edit.payMethod ?? "bebas", payBank: edit.payBank ?? undefined, birthdayMonth: edit.birthdayMonth ? "1" : undefined }
    : {};
  const v = (k: string) => (state.values ? state.values[k]?.[0] : base[k]);
  const listOf = (k: "itemIds" | "branchIds") => state.values?.[k] ?? edit?.[k];
  // Ubah Syarat (review m1): ids of the current terms that are not among the options are never dropped silently. A branch outside the
  // list is kept as a hidden value (dropping the last one would widen the code to every branch); an item no longer offered, or a medicine, is named
  // before saving, because the new version leaves it out.
  const hiddenBranches = edit ? (listOf("branchIds") ?? []).filter((x) => !branches.some((b) => b.id === x)) : [];
  const droppedItems = edit ? (listOf("itemIds") ?? []).filter((x) => !items.some((v) => v.id === x)).length : 0;
  // The value field follows the unit: switching unit clears it, so 10 % never silently becomes Rp10.
  const [kind, setKind] = useState(() => v("discountKind") ?? "percent");
  const [valueKey, setValueKey] = useState(0);
  const [pay, setPay] = useState(() => v("payMethod") ?? "bebas");
  const pair = "grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] items-start gap-4";
  return (
    <form ref={form} key={edit ? state.n ?? 0 : state.saved ?? 0} action={action} aria-label={edit ? `Ubah syarat ${edit.code}` : undefined} className="grid w-full min-w-0 gap-4">
      <ContextFields ctx={ctx} />
      <Key key={state.n ?? 0} />
      {edit && <input type="hidden" name="promoId" value={edit.promoId} />}
      {hiddenBranches.map((x) => <input key={x} type="hidden" name="branchIds" value={x} />)}

      <FormColumns side={(
        <>
          <FormSection title="Masa berlaku" stacked>
            <Field label="Mulai">{(c) => <FormDatePicker {...c} name="validFrom" defaultValue={v("validFrom")} required />}</Field>
            <Field label="Sampai">{(c) => <FormDatePicker {...c} name="validTo" defaultValue={v("validTo")} required />}</Field>
          </FormSection>
          <FormSection title="Batas pemakaian" stacked>
            {!edit && <Field label="Kuota" help="Berapa kali kode ini boleh dipakai.">{(c) => <FormInput {...c} name="quota" lock="digits" defaultValue={v("quota") ?? 50} placeholder="Contoh: 50" required />}</Field>}
            <Field label="Batas Pemakaian per Pasien" help="Kosongkan bila tanpa batas per pasien.">
              {(c) => <FormInput {...c} name="perPatientLimit" lock="digits" maxLength={4} defaultValue={v("perPatientLimit")} placeholder="Contoh: 1" />}
            </Field>
          </FormSection>
          <FormSection title="Cabang Berlaku" description="Kosongkan bila berlaku di semua cabang." stacked>
            <CheckList legend="Cabang Berlaku" name="branchIds" groups={[{ options: branches.map((b) => ({ id: b.id, label: b.name })) }]} checked={listOf("branchIds")} />
          </FormSection>
        </>
      )}>
        <FormSection title={edit ? "Syarat" : "Kode dan potongan"} description={edit ? "Syarat baru berlaku untuk pemakaian berikutnya. Yang sudah tercatat tidak berubah." : undefined} stacked>
          {!edit && (
            <Field label="Kode" help="Huruf dan angka yang disebutkan pasien di kasir.">
              {(c) => <FormInput {...c} name="code" lock="uppercaseCode" defaultValue={v("code")} placeholder="Contoh: MEMBER10" required className="uppercase placeholder:normal-case" />}
            </Field>
          )}
          <div className={pair}>
            <div className="grid min-w-0 content-start gap-2 text-sm">
              <span id={`${id}-dk`} className="font-medium">Jenis Potongan</span>
              <FormSegmented
                name="discountKind"
                value={kind}
                onValueChange={(v) => {
                  setKind(v);
                  setValueKey((n) => n + 1);
                }}
                aria-labelledby={`${id}-dk`}
                options={[
                  { value: "percent", label: "Persen (%)" },
                  { value: "rupiah", label: "Rupiah (Rp)" },
                ]}
              />
            </div>
            <Field label={kind === "percent" ? "Nilai Potongan (%)" : "Nilai Potongan (Rp)"}>
              {(c) => (
                <span className="flex min-w-0 items-center gap-2 text-sm">
                  {kind === "rupiah" && <span aria-hidden="true" className="text-muted-foreground">Rp</span>}
                  <FormInput
                    {...c}
                    key={valueKey}
                    name="discountValue"
                    defaultValue={v("discountKind") === kind ? v("discountValue") : undefined}
                    lock={kind === "percent" ? "digits" : "rupiah"}
                    maxLength={kind === "percent" ? 3 : 17}
                    placeholder={kind === "percent" ? "Contoh: 10" : "Contoh: 50.000"}
                    required
                  />
                  {kind === "percent" && <span aria-hidden="true" className="text-muted-foreground">%</span>}
                </span>
              )}
            </Field>
            {kind === "percent" && (
              <Field label="Potongan paling banyak (Rp)" help="Kosongkan bila tanpa batas.">
                {(c) => <FormInput {...c} name="maxDiscount" lock="rupiah" defaultValue={v("maxDiscount")} placeholder="Contoh: 200.000" />}
              </Field>
            )}
          </div>
        </FormSection>

        <FormSection title="Syarat pemakaian" description="Semua boleh kosong. Kasir melihat syarat ini saat memilih kode." stacked>
          <div className={pair}>
            <Field label="Belanja minimum (Rp)" help="Total tagihan sebelum diskon, tanpa obat.">
              {(c) => <FormInput {...c} name="minSpend" lock="rupiah" defaultValue={v("minSpend")} placeholder="Contoh: 1.000.000" />}
            </Field>
            <div className="grid min-w-0 content-start gap-2 text-sm">
              <span id={`${id}-pw`} className="font-medium">Bayar dengan</span>
              <FormSegmented name="payMethod" value={pay} onValueChange={setPay} aria-labelledby={`${id}-pw`}
                options={[{ value: "bebas", label: "Bebas" }, { value: "edc", label: "EDC" }, { value: "qris", label: "QRIS" }]} />
            </div>
            {pay === "edc" && (
              <Field label="Bank di EDC" help="Kosongkan bila semua bank boleh.">
                {(c) => <FormInput {...c} name="payBank" lock="letters" maxLength={40} defaultValue={v("payBank")} placeholder="Contoh: CIMB" />}
              </Field>
            )}
          </div>
          {pay !== "bebas" && <p className="m-0 text-sm text-muted-foreground">Pasien membayarnya sekaligus dengan satu pembayaran. Uang kembali yang dibayar bank ke pemegang kartu bukan kode promo.</p>}
          <label className="flex min-h-[var(--target)] min-w-0 items-center gap-2.5 text-sm">
            <input type="checkbox" name="birthdayMonth" value="1" defaultChecked={v("birthdayMonth") === "1"} className="size-4 shrink-0 accent-[var(--tint)]" />
            <span>Hanya di bulan ulang tahun pasien</span>
          </label>
        </FormSection>

        <FormSection title="Berlaku untuk" description="Pilih satu atau lebih. Obat tidak ada di daftar ini karena tidak boleh dipromosikan." stacked>
          <CheckList legend="Berlaku untuk" name="itemIds" groups={KINDS.map(([k, label]) => ({ label, options: items.filter((x) => x.kind === k).map((x) => ({ id: x.id, label: x.name })) }))} checked={listOf("itemIds")} />
          {droppedItems > 0 && (
            <p role="note" className="m-0 text-sm text-[var(--warning)]">{`${droppedItems} item di syarat lama sudah tidak aktif atau termasuk obat, dan tidak ikut di syarat baru.`}</p>
          )}
        </FormSection>
      </FormColumns>

      <FormNotice answer={state} />
      <FormFoot>
        <Button variant="ghost" asChild><Link href="/situs/promo">Batal</Link></Button>
        <SubmitButton>{edit ? "Simpan Syarat Baru" : "Simpan Kode Promo"}</SubmitButton>
      </FormFoot>
    </form>
  );
}

export function TogglePromoButton({
  ctx,
  promoId,
  code,
  active,
}: {
  ctx: RenderedContext;
  promoId: string;
  code: string;
  active: boolean;
}) {
  // Keyed per mount and rotated on every known answer (HYG-AUDIT-48); the answer, success included, is shown next to the button.
  const [state, action] = useActionState<PromoActionState, FormData>(togglePromoAction, {});
  return (
    <form action={action} key={state.n ?? 0} className="inline-grid min-w-0 justify-items-end gap-1 @min-[48em]:justify-items-start">
      <ContextFields ctx={ctx} />
      <Key />
      <input type="hidden" name="promoId" value={promoId} />
      <input type="hidden" name="nextActive" value={String(!active)} />
      <SubmitButton variant="ghost" size="sm" aria-label={`${active ? "Nonaktifkan" : "Aktifkan"} ${code}`}>{active ? "Nonaktifkan" : "Aktifkan"}</SubmitButton>
      {state.error && <span role="alert" className="text-xs text-[var(--danger)]">{state.error}</span>}
      {state.ok && <span role="status" className="text-xs text-[var(--success)]">{state.ok}</span>}
    </form>
  );
}

// Ubah Kuota (promo_code_set; never below the uses already taken).
export function QuotaPromoForm({ ctx, promoId, code, quota, used }: { ctx: RenderedContext; promoId: string; code: string; quota: number; used: number }) {
  const [state, action] = useActionState<PromoActionState, FormData>(quotaPromoAction, {});
  return (
    <form action={action} key={state.n ?? 0} aria-label={`Ubah kuota ${code}`} className="grid min-w-0">
      <ContextFields ctx={ctx} />
      <Key />
      <input type="hidden" name="promoId" value={promoId} />
      <FormSection title="Kuota" description="Berapa kali kode ini boleh dipakai." foot={(
        <div className="grid min-w-0 gap-3">
          <FormNotice answer={state} />
          <FormFoot><SubmitButton variant="outline">Simpan Kuota</SubmitButton></FormFoot>
        </div>
      )}>
        <Field label="Kuota" help={`Minimal ${Math.max(used, 1)} (sudah terpakai ${used}).`}>
          {(c) => <FormInput {...c} name="quota" lock="digits" maxLength={7} defaultValue={state.values?.quota?.[0] ?? String(quota)} placeholder="Contoh: 100" required />}
        </Field>
      </FormSection>
    </form>
  );
}
