"use client";
// Shift Kasir forms (UX-15; T-085): Buka Kasir and the recount after a reviewer rejected (the first count and the one after it: count-blind.tsx). Each write form posts its rendered context (HYG-009 B2-1) and a fresh idempotency key (remounted
// after every answer: n). The count shows the live difference against the expected cash and asks for the reason only when it differs.
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { rp } from "../labels";
import { countAction, openAction, type ShiftState } from "./actions";
import { nameParts, signed } from "./labels";
import { FormSelect } from "../../../../components/ui/form-select";
import { FormFoot, FormSection } from "../../../../components/templates/form-page";
import { Field } from "../../../../components/ui/field";
import { FIELD_INPUT, FIELD_LABEL } from "../../../../components/ui/form-styles";
import { FormInput } from "../../../../components/ui/form-input";
import type { FloatWaiting } from "../../../../modules/accounting/cash/cash";
import { FormNotice } from "../../../../components/ui/form-notice";
import { SubmitButton } from "../../../../components/ui/submit-button";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

// Buka Kasir: the float (Modal awal) of the signed-in person's own drawer; a tenant-wide cashier names the branch.
// The branch starts empty unless there is one only; `waiting`: what the shift before left in the drawer, shown and never filled in, because it is counted.
// hint: "auto" for a cashier (a payment opens the drawer too), "own" for a role that mostly looks at the shifts of others.
export function OpenForm({ ctx, branches, hint: note, waiting = [] }: { ctx: RenderedContext; branches: { id: string; name: string }[] | null; hint: "auto" | "own"; waiting?: FloatWaiting[] }) {
  const [s, act] = useActionState<ShiftState, FormData>(openAction, {});
  const [branch, setBranch] = useState(s.values?.branch ?? (branches?.length === 1 ? branches[0].id : ""));
  const left = branches ? waiting.find((w) => w.branch_id === branch) : waiting[0];
  return (
    <form action={act} key={`o${s.n ?? 0}`} aria-label="Buka kasir" className="min-w-0">
      <ContextFields ctx={ctx} /><Key />
      <FormSection title="Buka shift Anda" description={note === "own" ? "Ini membuka laci Anda sendiri. Shift kasir lain ada di riwayat." : "Jika kasir belum dibuka, pembayaran pertama akan membukanya dengan uang yang ditinggalkan shift sebelumnya."}
        foot={<FormFoot><SubmitButton pendingLabel="Memproses…">Buka Kasir</SubmitButton></FormFoot>}>
        {branches && (
          <Field label="Cabang">
            {(c) => (
              <FormSelect {...c} name="branch" value={branch} onChange={(e) => setBranch(e.target.value)} required>
                <option value="">Pilih cabang</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </FormSelect>
            )}
          </Field>
        )}
        {left && !left.own && left.left > 0 && (
          <Field label="Laci yang dipakai">
            {(c) => (
              <FormSelect {...c} key={left.branch_id} name="drawer" defaultValue={s.values?.drawer ?? ""} required>
                <option value="">Pilih laci</option>
                <option value="take">{`Melanjutkan laci ${left.from_cashier ? nameParts(left.from_cashier)[0] : "shift sebelumnya"}`}</option>
                <option value="own">Laci lain, uangnya terpisah</option>
              </FormSelect>
            )}
          </Field>
        )}
        {/* Empty by default (the action reads an empty float as Rp0); thousand dots allowed while typing. */}
        <Field label="Modal awal (Rp)" help={left ? `${[left.left > 0 || !left.added ? `${left.own || !left.from_cashier ? "Shift sebelumnya" : nameParts(left.from_cashier)[0]} meninggalkan ${rp(left.left)}` : "", left.added > 0 ? `${rp(left.added)} ditambah dari kas kecil` : ""].filter(Boolean).join(", ")}. Hitung dulu, lalu isi jumlah yang benar ada di laci.` : "Uang tunai yang sudah ada di laci saat shift mulai."}>
          {(c) => <FormInput {...c} lock="rupiah" name="opening_float" defaultValue={s.values?.opening_float ?? ""} placeholder="Contoh: 500.000 (kosong = Rp0)" className="tabular-nums" />}
        </Field>
        <FormNotice answer={s} />
      </FormSection>
    </form>
  );
}

// Hitung Ulang after a rejection: the counted cash; the live difference; the reason required when it differs. Never mount it on a shift
// whose amount is still hidden (blind count): `expected` is shown here.
export function CountForm({ ctx, shift, expected, threshold }: { ctx: RenderedContext; shift: string; expected: number; threshold: number }) {
  const [s, act] = useActionState<ShiftState, FormData>(countAction, {});
  const [counted, setCounted] = useState(s.values?.counted_cash ?? "");
  const id = useId();
  const n = /^\s*\d[\d.\s]*$/.test(counted) ? Number(counted.replace(/[.\s]/g, "")) : NaN;
  const diff = Number.isFinite(n) ? n - expected : null;
  return (
    <form action={act} key={`c${s.n ?? 0}`} aria-label="Hitung ulang" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="shift" value={shift} />
      <label htmlFor={`${id}-c`} className="grid min-w-0 content-start gap-2"><span className={FIELD_LABEL}>Uang tunai di laci (Rp)</span>
        <FormInput id={`${id}-c`} lock="rupiah" name="counted_cash" value={counted} onChange={(e) => setCounted(e.target.value)} placeholder="Masukkan total tunai di laci" aria-describedby={`${id}-d`} className="tabular-nums" />
      </label>
      <p id={`${id}-d`} aria-live="polite" className="m-0 text-sm font-semibold tabular-nums">{diff === null ? `Tunai yang diharapkan ${rp(expected)}` : signed(diff)}</p>
      {diff !== null && diff !== 0 && (
        <>
          <label htmlFor={`${id}-r`} className="grid min-w-0 content-start gap-2"><span className={FIELD_LABEL}>Alasan selisih</span>
            <textarea id={`${id}-r`} name="reason" rows={2} maxLength={500} defaultValue={s.values?.reason ?? ""} placeholder="Tulis alasan selisih kas" className={`${input} py-2`} />
          </label>
          <p className={hint}>{Math.abs(diff) > threshold ? `Selisih di atas ${rp(threshold)} diteruskan ke Owner.` : "Selisih menunggu persetujuan manajer."}</p>
        </>
      )}
      <FormNotice answer={s} />
      <SubmitButton pendingLabel="Memproses…" className="w-full">Hitung Ulang</SubmitButton>
    </form>
  );
}
