"use client";
// The proposals of Akan Habis (GF-5): taken over together or one by one. Ticked beforehand only where no limit stands or it rises; a lower one is
// ticked by the person and asked once more.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { DataTable } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { Button } from "../../../../components/ui/button";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../kasir/confirm";
import type { GoodsState } from "../run";
import { qty } from "../labels";
import { acceptLimits } from "./actions";

export type Proposed = { id: string; name: string; unit: string; weekly: number; min: number | null; target: number | null; minNew: number; targetNew: number; /** direction() of run-out.ts */ move: keyof typeof MOVE; basis: string };
const MOVE = { new: { label: "Baru", tone: "success" }, up: { label: "Naik", tone: "neutral" }, down: { label: "Turun", tone: "warning" } } as const;
const falls = (r: Proposed) => (r.minNew < r.min! ? `${r.name}: minimum ${qty(r.min)} menjadi ${qty(r.minNew, r.unit)}` : `${r.name}: isi sampai ${qty(r.target)} menjadi ${qty(r.targetNew, r.unit)}`);
const was = (n: number | null, unit: string) => (n === null ? "Belum diatur" : `Sekarang ${qty(n, unit)}`);
export function LimitForm({ ctx, branch, rows }: { ctx: RenderedContext; branch: string; rows: Proposed[] }) {
  const [s, act, pending] = useActionState<GoodsState, FormData>(acceptLimits, {});
  // DataTable draws every row twice (table and cards), so the choice is kept here and sent once, outside the table.
  const [off, setOff] = useState<ReadonlySet<string>>(() => new Set(rows.filter((r) => r.move === "down").map((r) => r.id)));
  const chosen = rows.filter((r) => !off.has(r.id)), lower = chosen.filter((r) => r.move === "down");
  const tick = (id: string, on: boolean) => setOff((x) => { const n = new Set(x); if (on) n.delete(id); else n.add(id); return n; });
  return (
    <form action={act} onReset={(e) => e.preventDefault()} aria-label="Usulan batas stok" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="branch" value={branch} />
      {chosen.map((r) => <input key={r.id} type="hidden" name="pick" value={`${r.id}:${r.minNew}:${r.targetNew}`} />)}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p aria-live="polite" className="m-0 text-sm">{`${chosen.length} dari ${rows.length} usulan dicentang.${rows.some((r) => r.move === "down") ? " Usulan yang menurunkan batas Anda centang sendiri." : ""}`}</p>
        <Button type="button" variant="ghost" size="sm" onClick={() => setOff(chosen.length > 0 ? new Set(rows.map((r) => r.id)) : new Set())}>{chosen.length > 0 ? "Hapus Semua Centang" : "Centang Semua"}</Button>
      </div>
      <DataTable caption="Usulan batas stok" rows={rows} rowKey={(r) => r.id} columns={[
        { id: "barang", label: "Barang", cell: (r) => (
          <label className="flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-3">
            <input type="checkbox" checked={!off.has(r.id)} onChange={(e) => tick(r.id, e.target.checked)} className="size-5 shrink-0" />
            <ItemCell name={r.name} code={r.basis} badge={<StatusBadge tone={MOVE[r.move].tone}>{MOVE[r.move].label}</StatusBadge>} />
          </label>
        ) },
        { id: "pakai", label: "Dipakai per minggu", numeric: true, cell: (r) => qty(Math.round(r.weekly * 10) / 10, r.unit) },
        { id: "min", label: "Batas minimum", numeric: true, cell: (r) => <><strong>{qty(r.minNew, r.unit)}</strong><span className="block text-xs text-muted-foreground">{was(r.min, r.unit)}</span></> },
        { id: "target", label: "Isi sampai", numeric: true, cell: (r) => <><strong>{qty(r.targetNew, r.unit)}</strong><span className="block text-xs text-muted-foreground">{was(r.target, r.unit)}</span></> },
      ]} />
      <FormNotice answer={s} />
      {/* the names of what falls, so the question is about these goods and not about "some limits" */}
      <ConfirmSubmit label={chosen.length > 0 ? `Pakai ${chosen.length} Usulan` : "Pakai Usulan"} variant="default" pending={pending}
        ask={() => (lower.length === 0 ? null : `Turunkan batas ${lower.length} barang? ${lower.slice(0, 5).map(falls).join("; ")}${lower.length > 5 ? `; dan ${lower.length - 5} barang lain` : ""}.`)} />
    </form>
  );
}
