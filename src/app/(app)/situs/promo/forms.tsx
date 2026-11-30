"use client";
// Client forms for Kode Promo & Voucher (/situs/promo; PR-77, UX-50; T-123).
import { useActionState, useId } from "react";
import { ContextFields } from "../../../../components/context-fields";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { createPromoAction, togglePromoAction, type PromoActionState } from "./actions";
import { FormCombobox } from "../../../../components/ui/form-select";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";

export function CreatePromoForm({
  ctx,
  services,
}: {
  ctx: RenderedContext;
  services: { id: string; name: string; code: string }[];
}) {
  const [state, action, pending] = useActionState<PromoActionState, FormData>(createPromoAction, {});
  const key = useId();
  return (
    <form action={action} className="grid w-full max-w-3xl min-w-0 gap-4 rounded-[var(--radius-group)] border border-border bg-card p-5 shadow-xs">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="idempotencyKey" value={`promo-create-${key}`} />
      <h2 className="m-0 text-base font-semibold text-foreground">Buat Kode Promo Baru</h2>

      <div className="grid min-w-0 grid-cols-1 items-start gap-3 min-[700px]:grid-cols-3">
        <label className="grid min-w-0 content-start gap-1.5 text-sm">
          <span className="font-medium">Kode</span>
          <input
            name="code"
            placeholder="MEMBER10"
            required
            className={`${FIELD_INPUT} uppercase`}
          />
        </label>
        <label className="grid min-w-0 content-start gap-1.5 text-sm">
          <span className="font-medium">Kuota</span>
          <input
            name="quota"
            type="number"
            min={1}
            defaultValue={50}
            placeholder="Contoh: 50"
            required
            className={FIELD_INPUT}
          />
        </label>
        <label className="grid min-w-0 content-start gap-1.5 text-sm">
          <span className="font-medium">Layanan Berlaku</span>
          <FormCombobox
            name="itemId"
            required
            searchPlaceholder="Cari layanan…"
          >
            <option value="">Pilih layanan</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} — {s.name}
              </option>
            ))}
          </FormCombobox>
        </label>
      </div>

      <div className="grid min-w-0 grid-cols-1 items-start gap-3 min-[700px]:grid-cols-2">
        <div className="grid min-w-0 content-start gap-1.5 text-sm">
          <span id={`${key}-dk`} className="font-medium">Jenis Potongan</span>
          <FormSegmented
            name="discountKind"
            defaultValue="percent"
            aria-labelledby={`${key}-dk`}
            options={[
              { value: "percent", label: "Persen (%)" },
              { value: "rupiah", label: "Rupiah (Rp)" },
            ]}
          />
        </div>
        <label className="grid min-w-0 content-start gap-1.5 text-sm">
          <span className="font-medium">Nilai Potongan</span>
          <input
            name="discountValue"
            type="number"
            min={1}
            defaultValue={10}
            placeholder="Contoh: 10"
            required
            className={FIELD_INPUT}
          />
        </label>
      </div>

      <div className="grid min-w-0 grid-cols-1 items-start gap-3 min-[700px]:grid-cols-2">
        <label className="grid min-w-0 content-start gap-1.5 text-sm">
          <span className="font-medium">Mulai</span>
          <input
            name="validFrom"
            type="date"
            required
            className={FIELD_INPUT}
          />
        </label>
        <label className="grid min-w-0 content-start gap-1.5 text-sm">
          <span className="font-medium">Sampai</span>
          <input
            name="validTo"
            type="date"
            required
            className={FIELD_INPUT}
          />
        </label>
      </div>

      {(state.error || state.ok) && (
        <p
          role="status"
          className={
            state.error
              ? "m-0 rounded-[var(--radius-field)] bg-[var(--danger-soft)] px-3.5 py-2 text-[0.875rem] text-[var(--danger)]"
              : "m-0 rounded-[var(--radius-field)] bg-[var(--success-soft)] px-3.5 py-2 text-[0.875rem] text-[var(--success)]"
          }
        >
          {state.error ?? state.ok}
        </p>
      )}

      <div>
        <button
          type="submit"
          disabled={pending}
          className="inline-flex min-h-[var(--target)] cursor-pointer items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow-xs hover:bg-tint-pressed disabled:opacity-45"
        >
          {pending ? "Menyimpan..." : "Simpan Kode Promo"}
        </button>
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
      <button
        type="submit"
        disabled={pending}
        className="inline-flex min-h-8 cursor-pointer items-center justify-center rounded-lg border border-border bg-secondary px-3 text-xs font-medium text-secondary-foreground hover:bg-secondary-pressed disabled:opacity-45"
      >
        {pending ? "..." : active ? "Nonaktifkan" : "Aktifkan"}
      </button>
      {state.error && <span className="text-[0.75rem] text-[var(--danger)]">{state.error}</span>}
    </form>
  );
}
