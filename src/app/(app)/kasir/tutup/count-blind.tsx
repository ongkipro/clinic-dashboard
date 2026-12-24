"use client";
// Tutup Kasir, first count (PLAN rank 2; blind count, owner decision 2026-12-23): only the counted cash. The system amount is not on this
// form nor in the page's data; it shows once this count is stored. ReviewedCountForm is the count after a first count that differed: the amount
// is shown, and the reason is always asked because a reviewer decides (BILL-18). After a rejection the correction is forms.tsx CountForm.
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormInput } from "../../../../components/ui/form-input";
import { FIELD_INPUT, FIELD_LABEL } from "../../../../components/ui/form-styles";
import { FormNotice } from "../../../../components/ui/form-notice";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { rp } from "../labels";
import { countAction, type ShiftState } from "./actions";
import { signed } from "./labels";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

export function BlindCountForm({ ctx, shift }: { ctx: RenderedContext; shift: string }) {
  const [s, act] = useActionState<ShiftState, FormData>(countAction, {});
  const id = useId();
  return (
    <form action={act} key={`b${s.n ?? 0}`} aria-label="Tutup kasir" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="shift" value={shift} /><input type="hidden" name="first" value="1" />
      <label htmlFor={`${id}-c`} className="grid min-w-0 content-start gap-2"><span className={FIELD_LABEL}>Uang tunai di laci (Rp)</span>
        <FormInput id={`${id}-c`} lock="rupiah" name="counted_cash" defaultValue={s.values?.counted_cash ?? ""} placeholder="Masukkan total tunai di laci" aria-describedby={`${id}-d`} className="tabular-nums" />
      </label>
      <p id={`${id}-d`} className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">Hitung semua uang di laci, termasuk modal awal. Jumlah menurut sistem tampil setelah hitungan ini disimpan.</p>
      <FormNotice answer={s} />
      <SubmitButton pendingLabel="Memproses…" className="w-full">Tutup Kasir</SubmitButton>
    </form>
  );
}

export function ReviewedCountForm({ ctx, shift, expected, threshold, undecided }: { ctx: RenderedContext; shift: string; expected: number; threshold: number; undecided: number }) {
  const [s, act] = useActionState<ShiftState, FormData>(countAction, {});
  const [counted, setCounted] = useState(s.values?.counted_cash ?? "");
  const id = useId();
  const n = /^\s*\d[\d.\s]*$/.test(counted) ? Number(counted.replace(/[.\s]/g, "")) : NaN;
  const diff = Number.isFinite(n) ? n - expected : null;
  return (
    <form action={act} key={`r${s.n ?? 0}`} aria-label="Hitung ulang" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="shift" value={shift} />
      <label htmlFor={`${id}-c`} className="grid min-w-0 content-start gap-2"><span className={FIELD_LABEL}>Uang tunai di laci (Rp)</span>
        <FormInput id={`${id}-c`} lock="rupiah" name="counted_cash" value={counted} onChange={(e) => setCounted(e.target.value)} placeholder="Masukkan total tunai di laci" aria-describedby={`${id}-d`} className="tabular-nums" />
      </label>
      <p id={`${id}-d`} aria-live="polite" className="m-0 text-sm font-semibold tabular-nums">{diff === null ? `Tunai yang diharapkan ${rp(expected)}` : signed(diff)}</p>
      <label htmlFor={`${id}-r`} className="grid min-w-0 content-start gap-2"><span className={FIELD_LABEL}>Alasan selisih</span>
        <textarea id={`${id}-r`} name="reason" rows={2} maxLength={500} defaultValue={s.values?.reason ?? ""} placeholder="Tulis mengapa hitungan pertama berbeda" aria-describedby={`${id}-h`} className={`${FIELD_INPUT} py-2`} />
      </label>
      <p id={`${id}-h`} className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{Math.max(undecided, Math.abs(diff ?? 0)) > threshold ? `Selisih di atas ${rp(threshold)} diputuskan Owner.` : "Selisih diputuskan manajer atau Owner."}</p>
      <FormNotice answer={s} />
      <SubmitButton pendingLabel="Memproses…" className="w-full">Hitung Ulang</SubmitButton>
    </form>
  );
}
