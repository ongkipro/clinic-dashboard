"use client";
// Salin dari cabang (PF-7, 0541): a new branch takes over the ticked parts of another one. What it would add is counted beside every tick; what the branch has stays.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../components/templates/form-page";
import { Field } from "../../../../components/ui/field";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { CopyPart, CopySource } from "../../../../modules/org/branches/copy";
import { useSaid } from "../../keluhan/typed";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { copyBranchAction, type CopyState } from "./copy-actions";
import { COPY_PARTS } from "./labels";

export function CopyBranchForm({ ctx, branch, sources, owner }: { ctx: RenderedContext; branch: string; sources: CopySource[]; owner: boolean }) {
  const [s, act] = useActionState<CopyState, FormData>(useSaid(copyBranchAction), {});
  const [from, setFrom] = useState(sources[0]?.id ?? "");
  const [off, setOff] = useState<ReadonlySet<CopyPart>>(new Set());
  const source = sources.find((x) => x.id === from) ?? sources[0];
  const adds = (p: CopyPart) => (p === "prices" && !owner ? 0 : source?.parts[p]?.adds ?? 0);
  const picked = COPY_PARTS.filter((p) => adds(p.id) > 0 && !off.has(p.id));
  if (!source) return s.ok ? <FormNotice answer={s} /> : null; // copied: the branch is no longer new, the answer stays
  return (
    <form action={act} onReset={(e) => e.preventDefault()} aria-label="Salin dari cabang" className="min-w-0">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="branch" value={branch} />
      {picked.map((p) => <input key={p.id} type="hidden" name="part" value={p.id} />)}
      <FormSection title="Salin dari Cabang" description="Isi cabang baru dengan data cabang lain, lalu ubah yang berbeda. Yang sudah ada di cabang ini tidak diubah."
        foot={<div className="grid min-w-0 gap-3"><FormNotice answer={s} /><FormFoot><SubmitButton aria-disabled={picked.length === 0} pendingLabel="Menyalin…">Salin yang Dicentang</SubmitButton></FormFoot></div>}>
        <Field label="Salin dari">{(c) => (
          <FormSelect {...c} name="from" value={source.id} onValueChange={(v: string) => setFrom(v)}>
            {sources.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormSelect>
        )}</Field>
        <div role="group" aria-labelledby="salin-bagian" className="grid min-w-0 gap-1">
          <p id="salin-bagian" className="m-0 mb-1 text-sm font-medium">Yang disalin</p>
          {COPY_PARTS.map((p) => {
            const n = adds(p.id), has = source.parts[p.id]?.has ?? 0;
            const note = p.id === "prices" && !owner && has > 0 ? "Harga cabang hanya disalin oleh Owner" : n > 0 ? p.count(n) : has > 0 ? "Sudah ada di cabang ini" : "Belum ada di cabang asal";
            return (
              <label key={p.id} className="flex min-h-[var(--target)] min-w-0 items-center gap-3 text-sm">
                <input type="checkbox" disabled={n === 0} checked={n > 0 && !off.has(p.id)} className="size-5 shrink-0 accent-primary"
                  onChange={(e) => setOff((x) => { const y = new Set(x); if (e.target.checked) y.delete(p.id); else y.add(p.id); return y; })} />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{p.label}</span>
                <span className="min-w-0 text-right text-muted-foreground tabular-nums [overflow-wrap:anywhere]">{note}</span>
              </label>
            );
          })}
          <p className="m-0 mt-1 text-xs leading-relaxed text-muted-foreground">Stok, staf dan haknya, izin, alat, libur, target dan pasien tidak ikut disalin.</p>
        </div>
      </FormSection>
    </form>
  );
}
