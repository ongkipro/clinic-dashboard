"use client";
// Gudang & Depot forms (HYG-NAV-2): Tambah Depot and Pindah Antar Depot (one batch line). Each posts its rendered context and a per-mount
// idempotency key and remounts after each answer; the database decides.
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { createDepotAction, type DepotState, moveAction, updateDepotAction } from "./actions";
import { KIND_LABEL } from "./model";
import { FormSelect, FormCombobox } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { FormInput } from "../../../../components/ui/form-input";
import { RefusalAlert } from "../../../../components/ui/refusal-alert";

const input = FIELD_INPUT;
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
function Notice({ s }: { s: DepotState }) {
  return (
    <>
      <RefusalAlert state={s} />
      {s.ok && <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success">{s.ok}</p>}
    </>
  );
}

export function NewDepot({ ctx, branch }: { ctx: RenderedContext; branch: string }) {
  const [s, act, pending] = useActionState<DepotState, FormData>(createDepotAction, {});
  const n = useId(), k = useId();
  return (
    <form action={act} key={`d${s.n ?? 0}`} aria-label="Tambah depot" className="@container w-full max-w-3xl rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      {/* three columns only when the form holds 44 em of its own text; enlarged text or a narrow pane stacks (WCAG 1.4.10) */}
      <h2 className="m-0 mb-2 text-base font-semibold text-foreground">Tambah depot</h2>
      <div className="grid min-w-0 gap-2 @min-[44em]:grid-cols-[minmax(0,1fr)_12em_auto] @min-[44em]:items-end">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="branch" value={branch} />
      <label htmlFor={n} className="grid gap-1"><span>Nama depot</span><input id={n} name="name" required minLength={2} maxLength={60} placeholder="Contoh: Gudang Utama" className={input} /></label>
      <label htmlFor={k} className="grid gap-1"><span>Jenis</span>
        <FormSelect id={k} name="kind" defaultValue="gudang">{Object.entries(KIND_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</FormSelect></label>
      <Button type="submit" variant="secondary" aria-disabled={pending}>Tambah Depot</Button>
      <div className="@min-[44em]:col-span-3"><Notice s={s} /></div>
      </div>
    </form>
  );
}

export type BatchOption = { depotId: string; batchId: string; label: string };
export function MoveForm({ ctx, depots, batches }: { ctx: RenderedContext; depots: { id: string; name: string }[]; batches: BatchOption[] }) {
  const [s, act, pending] = useActionState<DepotState, FormData>(moveAction, {});
  const [from, setFrom] = useState(depots[0]?.id ?? "");
  const ids = { f: useId(), t: useId(), b: useId(), q: useId() };
  const mine = batches.filter((b) => b.depotId === from);
  return (
    <form action={act} key={`m${s.n ?? 0}`} aria-label="Pindah antar depot" className="@container w-full max-w-3xl rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      <h2 className="m-0 mb-2 text-base font-semibold text-foreground">Pindah stok antar depot</h2>
      <div className="grid min-w-0 gap-2 @min-[36em]:grid-cols-2 items-start">
      <ContextFields ctx={ctx} /><Key />
      <label htmlFor={ids.f} className="grid gap-1"><span>Dari depot</span>
        <FormSelect id={ids.f} name="from" value={from} onChange={(e) => setFrom(e.target.value)}>{depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</FormSelect></label>
      <label htmlFor={ids.t} className="grid gap-1"><span>Ke depot</span>
        <FormSelect id={ids.t} name="to" defaultValue={depots.find((d) => d.id !== from)?.id}>{depots.filter((d) => d.id !== from).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</FormSelect></label>
      <label htmlFor={ids.b} className="grid gap-1"><span>Batch</span>
        <FormCombobox key={from} id={ids.b} name="batch" required defaultValue="" searchPlaceholder="Cari batch stok…">
          <option value="" disabled>{mine.length === 0 ? "Tidak ada stok layak di depot ini" : "Pilih batch"}</option>
          {mine.map((b) => <option key={b.batchId} value={b.batchId}>{b.label}</option>)}
        </FormCombobox></label>
      <label htmlFor={ids.q} className="grid gap-1"><span>Jumlah</span><FormInput id={ids.q} lock="none" inputMode="decimal" name="quantity" required placeholder="Contoh: 1.000 atau 2,5" /></label>
      <div className="grid gap-2 @min-[36em]:col-span-2"><Notice s={s} /><Button type="submit" aria-disabled={pending || mine.length === 0} className="justify-self-start">Pindahkan</Button></div>
      </div>
    </form>
  );
}

// Ubah depot (HYG-AUDIT-46): a disclosure per depot for PH / PU: name, the treatment room of a ruang depot, Aktif. The default gudang
// keeps Aktif (receipts land there).
export function EditDepot({ ctx, depot, rooms }: {
  ctx: RenderedContext; depot: { id: string; name: string; kind: string; room_id: string | null; active: boolean; is_default: boolean }; rooms: { id: string; name: string }[];
}) {
  const [s, act, pending] = useActionState<DepotState, FormData>(updateDepotAction, {});
  const [open, setOpen] = useState(false);
  const ids = { n: useId(), r: useId() };
  // a save running or an error showing keeps the form and its key: Tutup then leaves it mounted (HYG-AUDIT-96)
  if (!open && !pending && !s.error) return <Button type="button" variant="plain" className="justify-self-start" aria-label={`Ubah ${depot.name}`} onClick={() => setOpen(true)}>Ubah</Button>;
  return (
    <form action={act} key={`e${s.n ?? 0}`} aria-label={`Ubah depot ${depot.name}`} className="grid min-w-0 gap-2 border-t border-[var(--separator)] pt-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="depot" value={depot.id} />
      <label htmlFor={ids.n} className="grid gap-1"><span>Nama depot</span>
        <input id={ids.n} name="name" required minLength={2} maxLength={60} defaultValue={depot.name} placeholder="Contoh: Depot Ruang 1" className={input} /></label>
      {depot.kind === "ruang" && (
        <label htmlFor={ids.r} className="grid gap-1"><span>Ruang tindakan</span>
          <FormSelect id={ids.r} name="room" defaultValue={depot.room_id ?? ""}>
            <option value="">Belum ditautkan</option>
            {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </FormSelect></label>
      )}
      {depot.is_default ? <input type="hidden" name="active" value="on" /> : (
        <label className="flex min-h-[var(--target)] items-center gap-3"><input type="checkbox" name="active" defaultChecked={depot.active} className="size-5" /> Aktif</label>
      )}
      <Notice s={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" variant="secondary" aria-disabled={pending}>Simpan Depot</Button>
        <Button type="button" variant="plain" onClick={() => setOpen(false)}>Tutup</Button>
      </div>
    </form>
  );
}
