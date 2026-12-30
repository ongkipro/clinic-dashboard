"use client";
// Forms of Permintaan Barang (GF-3): Minta Barang with what the other branches have, Tolak and Batalkan.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormColumns, FormGuide, FormSection } from "../../../../components/templates/form-page";
import { useAnnounce } from "../../../../components/ui/announcer";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormCombobox, FormSelect } from "../../../../components/ui/form-select";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { formatQtyId } from "../../../../modules/import/sheet";
import type { Elsewhere } from "../../../../modules/inventory/requests";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { FORM, FormEnd, stay } from "../../pembelian/form-parts";
import { date, qty } from "../labels";
import { askAction, type AskState, closeAction } from "./actions";

export function AskForm({ ctx, elsewhere, start }: { ctx: RenderedContext; elsewhere: Elsewhere; start: { itemId: string; quantity: number }[] }) {
  const [s, act] = useActionState<AskState, FormData>(askAction, {});
  const item = new Map(elsewhere.items.map((i) => [i.id, i]));
  const [rows, setRows] = useState(() => start.filter((x) => item.has(x.itemId)).slice(0, 20).map((x) => ({ id: x.itemId, q: x.quantity > 0 ? formatQtyId(x.quantity) : "" })));
  const [to, setTo] = useState(""), [by, setBy] = useState(""), [note, setNote] = useState("");
  const stock = (id: string) => elsewhere.stock.filter((x) => x.item_id === id);
  const branch = (id: string) => elsewhere.branches.find((b) => b.id === id)?.name ?? "";
  const covers = (b: string) => rows.filter((r) => stock(r.id).some((x) => x.branch_id === b)).length;
  return (
    <form action={act} onReset={stay} aria-label="Minta barang" noValidate className={FORM}>
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      <FormColumns side={<FormGuide title="Setelah dikirim" items={["Cabang yang diminta mengirimnya lewat Kirim Transfer, Pembelian lewat Buat PO. Boleh sebagian.", "Jawabannya terlihat di Permintaan Barang, juga bila ditolak.", "Stok baru bertambah setelah barangnya diterima."]} />}>
        <FormSection title="Barang yang diminta" stacked description="Di bawah setiap barang terlihat cabang lain yang punya stok layak pakai.">
          {rows.map((r) => {
            const i = item.get(r.id)!, there = stock(r.id);
            return (
              <div key={r.id} className="grid min-w-0 gap-1 border-0 border-t border-solid border-border pt-4 first:border-t-0 first:pt-0">
                <div className="flex min-w-0 flex-wrap items-end gap-2">
                  <div className="min-w-0 flex-[1_1_14rem]"><Field label={`${i.name} (${i.unit})`} error={s.fields?.[`q:${r.id}`]}>{(c) => (
                    <FormInput {...c} name={`q:${r.id}`} lock="none" inputMode="decimal" defaultValue={r.q} onChange={(e) => { const q = e.target.value; setRows((xs) => xs.map((x) => (x.id === r.id ? { ...x, q } : x))); }} placeholder="Jumlah" />
                  )}</Field></div>
                  <Button type="button" variant="ghost" aria-label={`Hapus ${i.name}`} onClick={() => setRows((xs) => xs.filter((x) => x.id !== r.id))}>Hapus</Button>
                </div>
                <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{[`Di sini ${qty(i.here, i.unit)}`, there.length === 0 ? "cabang lain tidak punya" : there.map((x) => `${branch(x.branch_id)} ${qty(x.free, i.unit)}, kedaluwarsa paling dekat ${date(x.expiry)}`).join("; ")].join(" · ")}</p>
              </div>
            );
          })}
          {rows.length < 20 && <Field label="Tambah barang">{(c) => (
            <FormCombobox {...c} value="" onChange={(e) => { const id = e.target.value; if (id) setRows((xs) => [...xs, { id, q: "" }]); }} searchPlaceholder="Cari barang…">
              <option value="">Pilih barang</option>
              {elsewhere.items.filter((i) => !rows.some((r) => r.id === i.id)).map((i) => <option key={i.id} value={i.id}>{`${i.name} (${i.unit})`}</option>)}
            </FormCombobox>
          )}</Field>}
        </FormSection>
        <FormSection title="Diminta ke mana" stacked>
          <Field label="Minta ke">{(c) => (
            <FormSelect {...c} name="to" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="" disabled>Pilih cabang atau Pembelian</option>
              {elsewhere.branches.map((b) => <option key={b.id} value={b.id}>{rows.length > 0 ? `${b.name} (punya ${covers(b.id)} dari ${rows.length} barang)` : b.name}</option>)}
              <option value="pembelian">Pembelian, dibeli dari pemasok</option>
            </FormSelect>
          )}</Field>
          <Field label="Perlu sebelum" optional>{(c) => <FormDatePicker {...c} name="needed_by" value={by} onValueChange={setBy} />}</Field>
          <Field label="Catatan" optional help="Jangan tulis nama pasien.">{(c) => <FormInput {...c} name="note" lock="none" maxLength={300} defaultValue={note} onChange={(e) => setNote(e.target.value)} placeholder="Contoh: untuk jadwal akhir pekan" />}</Field>
        </FormSection>
      </FormColumns>
      <FormEnd answer={s} back="/stok/permintaan"><SubmitButton pendingLabel="Mengirim…">Kirim Permintaan</SubmitButton></FormEnd>
    </form>
  );
}

const useSaid = (onOk?: () => void) => {
  const announce = useAnnounce();
  return useActionState<AskState, FormData>(async (p, f) => { const r = await closeAction(p, f); if (r.ok) { onOk?.(); announce(r.ok); } return r; }, {});
};
/** `rest`: a part was already sent, so only the rest is refused. */
export function RefuseForm({ ctx, request, who, rest }: { ctx: RenderedContext; request: string; who: string; rest: boolean }) {
  const [reason, setReason] = useState("");
  const [s, act] = useSaid(() => setReason(""));
  const [open, setOpen] = useState(false);
  const label = rest ? "Tolak Sisanya" : "Tolak";
  if (!open) return <Button type="button" variant="ghost" aria-label={`${label} permintaan ${who}`} onClick={() => setOpen(true)}>{`${label}…`}</Button>;
  return (
    <form action={act} key={s.n ?? 0} aria-label={`${label} permintaan ${who}`} noValidate className="grid w-full min-w-0 max-w-xl gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="request" value={request} /><input type="hidden" name="outcome" value="refused" />
      <Field label="Alasan ditolak">{(c) => <FormInput {...c} name="reason" lock="none" required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Contoh: stok kami juga tinggal sedikit" />}</Field>
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <SubmitButton variant="destructive" pendingLabel="Menolak…">Tolak Permintaan</SubmitButton>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Kembali</Button>
      </div>
    </form>
  );
}
export function WithdrawForm({ ctx, request, what }: { ctx: RenderedContext; request: string; what: string }) {
  const [s, act] = useSaid();
  return (
    <form action={act} key={s.n ?? 0} aria-label={`Batalkan permintaan ${what}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="request" value={request} />
      <FormNotice answer={s} />
      <SubmitButton variant="ghost" className="justify-self-start" pendingLabel="Membatalkan…">Batalkan Permintaan</SubmitButton>
    </form>
  );
}
