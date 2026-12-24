"use client";
// Gudang & Depot forms (HYG-NAV-2): Tambah Depot, Pindah Stok (a row per batch) and Ubah, each in the shared sheet, which holds the
// idempotency key and closes on a saved answer. What was typed survives a refusal (stay; the pickers are controlled). The database decides.
import { ArrowLeftRight, Plus } from "lucide-react";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { stay } from "../../pembelian/form-parts";
import { BatchRows } from "../batch-rows";
import { createDepotAction, type DepotState, moveAction, updateDepotAction } from "./actions";
import { KIND_LABEL } from "./model";

const form = "grid min-w-0 gap-4";
const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 min-[700px]:grid-cols-2";

export function NewDepot({ ctx, branch, prominent, rooms }: { ctx: RenderedContext; branch: string; prominent: boolean; rooms: Depot[] }) {
  const [s, act] = useActionState<DepotState, FormData>(createDepotAction, {});
  return (
    <FormSheet label="Tambah Depot" icon={<Plus aria-hidden="true" />} note="Depot adalah tempat menyimpan stok di cabang ini." prominent={prominent} answer={s}>{(key, fresh) => (
      <form action={act} onReset={stay} aria-label="Tambah depot" className={form}>
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="branch" value={branch} />
        <div className={grid2}>
          <Field label="Nama depot">{(c) => <input {...c} name="name" required minLength={2} maxLength={60} placeholder="Contoh: Gudang Utama" className={FIELD_INPUT} />}</Field>
          <KindField rooms={rooms} />
        </div>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Tambah Depot" />
      </form>
    )}</FormSheet>
  );
}
// A treatment-room depot asks for its room at once: the record of a treatment takes its room from there.
function KindField({ rooms }: { rooms: Depot[] }) {
  const [kind, setKind] = useState("gudang");
  return (<>
    <Field label="Jenis">{(c) => (
      <FormSelect {...c} name="kind" value={kind} onValueChange={setKind}>{Object.entries(KIND_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</FormSelect>
    )}</Field>
    {kind === "ruang" && <RoomField room="" rooms={rooms} />}
  </>);
}

export type BatchOption = { depotId: string; batchId: string; label: string };
type Depot = { id: string; name: string };
export function MoveForm({ ctx, depots, batches }: { ctx: RenderedContext; depots: Depot[]; batches: BatchOption[] }) {
  const [s, act] = useActionState<DepotState, FormData>(moveAction, {});
  return (
    <FormSheet label="Pindah Stok" icon={<ArrowLeftRight aria-hidden="true" />} note="Pindahkan stok dari satu depot ke depot lain di cabang ini." prominent answer={s}>{(key, fresh) => (
      <form action={act} onReset={stay} aria-label="Pindah antar depot" className={form}>
        <ContextFields ctx={ctx} />{key}
        <MoveFields depots={depots} batches={batches} />
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Pindahkan" />
      </form>
    )}</FormSheet>
  );
}
// Its own state, so a new opening starts clean. The first depot with something to move is the start.
function MoveFields({ depots, batches }: { depots: Depot[]; batches: BatchOption[] }) {
  const [from, setFrom] = useState(depots.find((d) => batches.some((b) => b.depotId === d.id))?.id ?? depots[0]?.id ?? "");
  const [to, setTo] = useState("");
  const targets = depots.filter((d) => d.id !== from);
  return (
    <div className={grid2}>
      <Field label="Dari depot">{(c) => (
        <FormSelect {...c} name="from" value={from} onValueChange={setFrom}>{depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</FormSelect>
      )}</Field>
      <Field label="Ke depot">{(c) => (
        <FormSelect {...c} name="to" value={targets.some((d) => d.id === to) ? to : targets[0]?.id ?? ""} onValueChange={setTo}>{targets.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</FormSelect>
      )}</Field>
      <div className="min-w-0 min-[700px]:col-span-2">
        <BatchRows key={from} options={batches.filter((b) => b.depotId === from).map((b) => ({ id: b.batchId, label: b.label }))} qtyName="quantity" placeholder="Contoh: 1.000 atau 2,5" />
      </div>
    </div>
  );
}

// Ubah (HYG-AUDIT-46) for PH / PU: name, the treatment room of a ruang depot, Aktif. The default gudang keeps Aktif (receipts land there).
export function EditDepot({ ctx, depot, rooms }: {
  ctx: RenderedContext; depot: { id: string; name: string; kind: string; room_id: string | null; active: boolean; is_default: boolean }; rooms: { id: string; name: string }[];
}) {
  const [s, act] = useActionState<DepotState, FormData>(updateDepotAction, {});
  return (
    <div className="grid min-w-0 justify-items-start gap-2">
      <FormSheet label={`Ubah ${depot.name}`} note={depot.is_default ? "Depot utama menerima stok baru, jadi selalu aktif." : "Depot yang masih berisi stok tidak bisa dinonaktifkan."}
        button="Ubah" buttonLabel={`Ubah ${depot.name}`} answer={s}>{(key, fresh) => (
        <form action={act} onReset={stay} aria-label={`Ubah depot ${depot.name}`} className={form}>
          <ContextFields ctx={ctx} />{key}<input type="hidden" name="depot" value={depot.id} />
          <div className={depot.kind === "ruang" ? grid2 : "grid min-w-0"}>
            <Field label="Nama depot">{(c) => <input {...c} name="name" required minLength={2} maxLength={60} defaultValue={depot.name} placeholder="Contoh: Depot Ruang 1" className={FIELD_INPUT} />}</Field>
            {depot.kind === "ruang" && <RoomField room={depot.room_id ?? ""} rooms={rooms} />}
          </div>
          {depot.is_default ? <input type="hidden" name="active" value="on" /> : (
            <label className="flex min-h-[var(--target)] items-center gap-3"><input type="checkbox" name="active" defaultChecked={depot.active} className="size-5" /> Aktif</label>
          )}
          {fresh && <FormNotice answer={s} />}
          <SheetButtons save="Simpan Depot" />
        </form>
      )}</FormSheet>
    </div>
  );
}
function RoomField({ room, rooms }: { room: string; rooms: { id: string; name: string }[] }) {
  const [v, set] = useState(room);
  return (
    <Field label="Ruang tindakan">{(c) => (
      <FormSelect {...c} name="room" value={v} onValueChange={set}>
        <option value="">Belum ditautkan</option>
        {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
      </FormSelect>
    )}</Field>
  );
}
