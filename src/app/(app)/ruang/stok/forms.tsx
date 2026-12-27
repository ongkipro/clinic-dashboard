"use client";
// Forms of Stok Ruang (GF-2): Minta Isi Ruang, its answer in Siapkan, Buka Kemasan, Batas Isi and Hitung Ruang.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormColumns, FormGuide, FormSection } from "../../../../components/templates/form-page";
import { useAnnounce } from "../../../../components/ui/announcer";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormCombobox, FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { formatQtyId } from "../../../../modules/import/sheet";
import type { Refill } from "../../../../modules/inventory/rooms";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { FormEnd } from "../../pembelian/form-parts";
import { closeRefillAction, countAction, issueRefillAction, levelAction, openPackAction, refillAction, type RoomStockState } from "./actions";

type Goods = { id: string; name: string; unit: string };
type Action = (p: RoomStockState, f: FormData) => Promise<RoomStockState>;
const useSaid = (action: Action) => {
  const announce = useAnnounce();
  return useActionState<RoomStockState, FormData>(async (p, f) => { const r = await action(p, f); if (r.ok) announce(r.ok); return r; }, {});
};
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";

/** `proposal`: what is missing up to the level of the room; more goods can be added. */
export function RefillForm({ ctx, depot, room, goods, proposal }: { ctx: RenderedContext; depot: string; room: string; goods: Goods[]; proposal: { itemId: string; quantity: number }[] }) {
  const [s, act] = useSaid(refillAction);
  return (
    <FormSheet label="Minta Isi Ruang" prominent answer={s} note={`Apoteker mengisi ${room} dari gudang. Tidak perlu nama pasien.`}>{(key, fresh) => (
      <form action={act} aria-label="Minta isi ruang" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="depot" value={depot} />
        <RefillLines goods={goods} proposal={proposal} err={fresh ? s.fields : undefined} />
        <Field label="Catatan" optional>{(c) => <FormInput {...c} name="note" lock="none" maxLength={300} placeholder="Contoh: untuk jadwal besok pagi" />}</Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Kirim ke Apoteker" />
      </form>
    )}</FormSheet>
  );
}
function RefillLines({ goods, proposal, err }: { goods: Goods[]; proposal: { itemId: string; quantity: number }[]; err?: Record<string, string> }) {
  const byId = new Map(goods.map((g) => [g.id, g]));
  const [rows, setRows] = useState(() => proposal.filter((p) => byId.has(p.itemId)).map((p) => ({ id: p.itemId, q: formatQtyId(p.quantity) })));
  const left = goods.filter((g) => !rows.some((r) => r.id === g.id));
  return (
    <div className="grid min-w-0 gap-3">
      {proposal.length > 0 && <p className={muted}>Terisi dengan yang kurang dari batas isi ruang. Jumlahnya bisa diubah.</p>}
      {rows.map((r) => (
        <div key={r.id} className="flex min-w-0 flex-wrap items-end gap-2">
          <div className="min-w-0 flex-[1_1_14rem]"><Field label={`${byId.get(r.id)!.name} (${byId.get(r.id)!.unit})`} error={err?.[`q:${r.id}`]}>{(c) => (
            <FormInput {...c} name={`q:${r.id}`} lock="none" inputMode="decimal" defaultValue={r.q} onChange={(e) => { const q = e.target.value; setRows((xs) => xs.map((x) => (x.id === r.id ? { ...x, q } : x))); }} placeholder="Jumlah" />
          )}</Field></div>
          <Button type="button" variant="ghost" aria-label={`Hapus ${byId.get(r.id)!.name}`} onClick={() => setRows((xs) => xs.filter((x) => x.id !== r.id))}>Hapus</Button>
        </div>
      ))}
      {left.length > 0 && (
        <Field label="Tambah barang">{(c) => (
          <FormCombobox {...c} value="" onChange={(e) => { const id = e.target.value; if (id) setRows((xs) => [...xs, { id, q: "" }]); }} searchPlaceholder="Cari barang…">
            <option value="">Pilih barang</option>
            {left.map((g) => <option key={g.id} value={g.id}>{`${g.name} (${g.unit})`}</option>)}
          </FormCombobox>
        )}</Field>
      )}
    </div>
  );
}

/** The room takes its own request back while the pharmacist has not answered. */
export function WithdrawRefill({ ctx, refill }: { ctx: RenderedContext; refill: string }) {
  const [s, act] = useSaid(closeRefillAction);
  if (s.ok) return <FormNotice answer={s} />;
  return (
    <form action={act} key={`w${s.n ?? 0}`} aria-label="Batalkan permintaan isi ruang" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="refill" value={refill} />
      <FormNotice answer={s} />
      <SubmitButton variant="outline" className="justify-self-start" pendingLabel="Membatalkan…">Batalkan Permintaan</SubmitButton>
    </form>
  );
}

/** Siapkan: what a room asked for, given out as a move from a store room; less than asked is possible. */
export function IssueRefillForm({ ctx, refill, depots }: { ctx: RenderedContext; refill: Refill; depots: { id: string; name: string; kind: string }[] }) {
  const [s, act] = useSaid(issueRefillAction);
  const [no, refuse] = useSaid(closeRefillAction);
  const [refusing, setRefusing] = useState(false);
  const [from, setFrom] = useState<string>();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const sources = depots.filter((d) => d.kind !== "ruang").sort((a, b) => Number(b.kind === "gudang") - Number(a.kind === "gudang"));
  if (s.ok || no.ok) return <FormNotice answer={s.ok ? s : no} />;
  return (
    <div className="grid min-w-0 gap-2">
      <form action={act} hidden={refusing} key={`i${s.n ?? 0}`} aria-label={`Isi ${refill.depot}`} className="grid min-w-0 gap-2">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="refill" value={refill.id} />
        {refill.lines.map((l) => (
          <Field key={l.item_id} label={`${l.name} (${l.unit})`} help={`Diminta ${formatQtyId(l.quantity)}, di ruang sekarang ${formatQtyId(l.there)}.`} error={s.fields?.[`q:${l.item_id}`]}>{(c) => (
            <FormInput {...c} name={`q:${l.item_id}`} lock="none" inputMode="decimal" defaultValue={typed[l.item_id] ?? formatQtyId(l.quantity)} onChange={(e) => { const q = e.target.value; setTyped((x) => ({ ...x, [l.item_id]: q })); }} />
          )}</Field>
        ))}
        <Field label="Keluarkan dari">{(c) => (
          <FormSelect {...c} name="from" defaultValue={from ?? sources[0]?.id ?? ""} onValueChange={setFrom}>{sources.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</FormSelect>
        )}</Field>
        <FormNotice answer={s} />
        <div className="flex min-w-0 flex-wrap gap-2">
          <SubmitButton variant="secondary" aria-disabled={sources.length === 0} pendingLabel="Mengeluarkan…">Isi Ruang</SubmitButton>
          <Button type="button" variant="ghost" onClick={() => setRefusing(true)}>Tolak…</Button>
        </div>
      </form>
      {refusing && (
        <form action={refuse} key={`t${no.n ?? 0}`} aria-label={`Tolak permintaan ${refill.depot}`} className="grid min-w-0 gap-2">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="refill" value={refill.id} />
          <Field label="Alasan ditolak">{(c) => <FormInput {...c} name="reason" lock="none" required minLength={3} maxLength={300} placeholder="Contoh: stok gudang habis, datang Senin" />}</Field>
          <FormNotice answer={no} />
          <div className="flex min-w-0 flex-wrap gap-2">
            <SubmitButton variant="destructive" pendingLabel="Menolak…">Tolak Permintaan</SubmitButton>
            <Button type="button" variant="ghost" onClick={() => setRefusing(false)}>Kembali</Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function OpenPackForm({ ctx, depot, name, batch }: { ctx: RenderedContext; depot: string; name: string; batch: { id: string; no: string } }) {
  const [s, act] = useSaid(openPackAction);
  return (
    <form action={act} key={`o${s.n ?? 0}`} aria-label={`Buka kemasan ${name}`} className="grid min-w-0 justify-items-end gap-1">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="depot" value={depot} /><input type="hidden" name="batch" value={batch.id} />
      <SubmitButton variant="outline" size="sm" pendingLabel="Mencatat…" aria-label={`Buka kemasan ${name}, batch ${batch.no}`}>Buka Kemasan</SubmitButton>
      {s.error && <FormNotice answer={s} />}
    </form>
  );
}

/** Batas Isi: how full the room is kept; pharmacist and manager. Without `item` the good is chosen first. */
export function LevelForm({ ctx, depot, goods, item, name, par }: { ctx: RenderedContext; depot: string; goods?: Goods[]; item?: string; name?: string; par?: number | null }) {
  const [s, act] = useSaid(levelAction);
  return (
    <FormSheet label="Batas Isi Ruang" button={item ? "Ubah Batas" : "Tambah Batas Isi"} buttonLabel={item ? `Ubah batas isi ${name}` : undefined} answer={s} note="Jumlah yang sebaiknya selalu ada di ruang ini. Perawat melihat yang kurang saat meminta isi ulang.">{(key, fresh) => (
      <form action={act} aria-label="Batas isi ruang" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="depot" value={depot} />
        {item ? <><input type="hidden" name="item" value={item} /><p className="m-0 text-sm font-medium">{name}</p></> : (
          <Field label="Barang">{(c) => <FormCombobox {...c} name="item" required defaultValue="" searchPlaceholder="Cari barang…"><option value="">Pilih barang</option>{goods!.map((g) => <option key={g.id} value={g.id}>{`${g.name} (${g.unit})`}</option>)}</FormCombobox>}</Field>
        )}
        <Field label="Batas isi" help="Kosongkan atau tulis 0 untuk menghapus batasnya.">{(c) => <FormInput {...c} name="par" lock="none" inputMode="decimal" defaultValue={formatQtyId(par)} placeholder="Contoh: 20" />}</Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}

/** Blind: the form names the goods and batches, never what the system says. */
export function CountForm({ ctx, depot, back, others, lines }: { ctx: RenderedContext; depot: string; back: string; /** counted by the pharmacist */ others: string[]; lines: { batch: string; name: string; unit: string; no: string; expiry: string }[] }) {
  const [s, act] = useSaid(countAction);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  if (s.ok) return <FormNotice answer={s} />;
  return (
    <form action={act} key={`c${s.n ?? 0}`} aria-label="Hitung ruang" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="depot" value={depot} />
      {lines.map((l) => <input key={l.batch} type="hidden" name="batch" value={l.batch} />)}
      <FormColumns side={<FormGuide title="Setelah dikirim" items={["Jumlah yang cocok langsung selesai.", "Yang berbeda menunggu keputusan manajer.", ...(others.length > 0 ? [`Dihitung apoteker: ${others.join(", ")}.`] : [])]} />}>
        <FormSection title="Barang di ruang" stacked>
          {lines.map((l) => (
            <Field key={l.batch} label={`${l.name} (${l.unit})${lines.some((o) => o !== l && o.name === l.name) ? `, batch ${l.no}` : ""}`} help={`Batch ${l.no}, kedaluwarsa ${l.expiry}`} error={s.fields?.[`q:${l.batch}`]}>{(c) => (
              <FormInput {...c} name={`q:${l.batch}`} lock="none" inputMode="decimal" defaultValue={typed[l.batch] ?? ""} onChange={(e) => { const q = e.target.value; setTyped((x) => ({ ...x, [l.batch]: q })); }} placeholder="Jumlah yang ada" />
            )}</Field>
          ))}
      <Field label="Catatan" optional>{(c) => <FormInput {...c} name="note" lock="none" maxLength={300} defaultValue={note} onChange={(e) => setNote(e.target.value)} placeholder="Contoh: satu kotak basah" />}</Field>
        </FormSection>
      </FormColumns>
      <FormEnd answer={s} back={back}><SubmitButton pendingLabel="Mengirim…">Kirim Hitungan</SubmitButton></FormEnd>
    </form>
  );
}
