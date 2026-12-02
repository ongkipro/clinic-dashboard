"use client";
// Client forms for Kode Promo & Voucher (/situs/promo; PR-77, UX-50; T-123).
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { createPromoAction, togglePromoAction, type PromoActionState } from "./actions";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";

// A plain checkbox list: the existing select primitives take one value, a promo takes several items and branches.
function CheckList({ legend, hint, name, options, checked = [] }: { legend: string; hint: string; name: string; options: { id: string; label: string }[]; checked?: string[] }) {
  return (
    <fieldset className="m-0 grid min-w-0 gap-1.5 border-0 p-0">
      <legend className="mb-0.5 text-sm font-medium">{legend}</legend>
      <span className="text-xs text-muted-foreground">{hint}</span>
      <div className="grid max-h-56 min-w-0 gap-0 overflow-y-auto rounded-lg border border-border bg-background px-3 py-1">
        {options.map((o) => (
          <label key={o.id} className="flex min-h-[var(--target)] min-w-0 items-center gap-2.5 text-sm">
            <input type="checkbox" name={name} value={o.id} defaultChecked={checked.includes(o.id)} className="size-4 shrink-0 accent-[var(--tint)]" />
            <span className="[overflow-wrap:anywhere]">{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="idempotencyKey" value={k} />;
}

export function CreatePromoForm({
  ctx,
  services,
  branches,
}: {
  ctx: RenderedContext;
  services: { id: string; name: string }[];
  branches: { id: string; name: string }[];
}) {
  // The idempotency key is a per-mount UUID (Key), remounted when the answer moves n: every known answer moves it, an unknown
  // outcome keeps it so the retry replays (HYG-AUDIT-22; useId gave the same key on every page load). A saved code resets the form.
  const [state, action, pending] = useActionState<PromoActionState, FormData>(createPromoAction, {});
  const id = useId();
  // React resets the form after every answer; the fields come back from the answer's values (refusal or unknown outcome) — review L3.
  const v = (k: string) => state.values?.[k]?.[0];
  // The value field follows the unit: switching unit clears it, so 10 % never silently becomes Rp10.
  const [kind, setKind] = useState(() => v("discountKind") ?? "percent");
  const [valueKey, setValueKey] = useState(0);
  return (
    <form key={state.saved ?? 0} action={action} className="grid w-full min-w-0 gap-4">
      <ContextFields ctx={ctx} />
      <Key key={state.n ?? 0} />

      <div className="grid min-w-0 grid-cols-1 items-start gap-3 min-[700px]:grid-cols-2">
        <label className="grid min-w-0 content-start gap-1.5 text-sm">
          <span className="font-medium">Kode</span>
          <FormInput name="code" lock="uppercaseCode" defaultValue={v("code")} placeholder="Contoh: MEMBER10" required className="uppercase" />
        </label>
        <label className="grid min-w-0 content-start gap-1.5 text-sm">
          <span className="font-medium">Kuota</span>
          <FormInput name="quota" lock="digits" defaultValue={v("quota") ?? 50} placeholder="Contoh: 50" required />
        </label>
      </div>

      <CheckList legend="Layanan Berlaku" hint="Pilih satu atau lebih layanan." name="itemIds" options={services.map((s) => ({ id: s.id, label: s.name }))} checked={state.values?.itemIds} />

      <div className="grid min-w-0 grid-cols-1 items-start gap-3 min-[700px]:grid-cols-2">
        <div className="grid min-w-0 content-start gap-1.5 text-sm">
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
        <label className="grid min-w-0 content-start gap-1.5 text-sm">
          <span className="font-medium">{kind === "percent" ? "Nilai Potongan (%)" : "Nilai Potongan (Rp)"}</span>
          <span className="flex min-w-0 items-center gap-2">
            {kind === "rupiah" && <span aria-hidden="true" className="text-muted-foreground">Rp</span>}
            <FormInput
              key={valueKey}
              name="discountValue"
              defaultValue={state.values?.discountKind?.[0] === kind ? v("discountValue") : undefined}
              lock={kind === "percent" ? "digits" : "rupiah"}
              maxLength={kind === "percent" ? 3 : 17}
              placeholder={kind === "percent" ? "Contoh: 10" : "Contoh: 50.000"}
              required
            />
            {kind === "percent" && <span aria-hidden="true" className="text-muted-foreground">%</span>}
          </span>
        </label>
      </div>

      <div className="grid min-w-0 grid-cols-1 items-start gap-3 min-[700px]:grid-cols-2">
        <label className="grid min-w-0 content-start gap-1.5 text-sm">
          <span className="font-medium">Mulai</span>
          <FormDatePicker name="validFrom" defaultValue={v("validFrom")} required />
        </label>
        <label className="grid min-w-0 content-start gap-1.5 text-sm">
          <span className="font-medium">Sampai</span>
          <FormDatePicker name="validTo" defaultValue={v("validTo")} required />
        </label>
      </div>

      <div className="grid min-w-0 grid-cols-1 items-start gap-3 min-[700px]:grid-cols-2">
        <CheckList legend="Cabang Berlaku" hint="Kosongkan bila berlaku di semua cabang." name="branchIds" options={branches.map((b) => ({ id: b.id, label: b.name }))} checked={state.values?.branchIds} />
        <label className="grid min-w-0 content-start gap-1.5 text-sm">
          <span className="font-medium">Batas Pemakaian per Pasien</span>
          <FormInput name="perPatientLimit" lock="digits" maxLength={4} defaultValue={v("perPatientLimit")} placeholder="Contoh: 1" />
          <span className="text-xs text-muted-foreground">Kosongkan bila tanpa batas per pasien.</span>
        </label>
      </div>

      {(state.error || state.ok) && (
        <p
          role="status"
          className={
            state.error
              ? "m-0 rounded-[var(--radius-field)] bg-[var(--danger-soft)] px-3.5 py-2 text-sm text-[var(--danger)]"
              : "m-0 rounded-[var(--radius-field)] bg-[var(--success-soft)] px-3.5 py-2 text-sm text-[var(--success)]"
          }
        >
          {state.error ?? state.ok}
        </p>
      )}

      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Menyimpan..." : "Simpan Kode Promo"}
        </Button>
      </div>
    </form>
  );
}

export function TogglePromoButton({
  ctx,
  promoId,
  active,
}: {
  ctx: RenderedContext;
  promoId: string;
  active: boolean;
}) {
  const [state, action, pending] = useActionState<PromoActionState, FormData>(togglePromoAction, {});
  return (
    <form action={action} className="inline-flex items-center gap-2">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="promoId" value={promoId} />
      <input type="hidden" name="nextActive" value={String(!active)} />
      <Button type="submit" variant="secondary" size="sm" disabled={pending}>
        {pending ? "Menyimpan..." : active ? "Nonaktifkan" : "Aktifkan"}
      </Button>
      {state.error && <span className="text-xs text-[var(--danger)]">{state.error}</span>}
    </form>
  );
}
