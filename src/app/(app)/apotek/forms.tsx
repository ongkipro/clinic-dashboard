"use client";
// Siapkan & Serahkan forms (UX-10; T-065). Every write form posts its rendered context (HYG-009 B2-1) and a fresh
// idempotency key (remounted after every answer: n). An answer that moves the row off the list is said above the list
// (Announcer), because the form leaves with its row. What was chosen or typed is kept in state outside the keyed form, as its
// default: a refusal ("Stok ... tidak cukup") must not stand beside another depot than the one it speaks about.
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { useAnnounce } from "../../../components/ui/announcer";
import { Button } from "../../../components/ui/button";
import { SubmitButton } from "../../../components/ui/submit-button";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import type { RenderedContext } from "../../../modules/org/context/context";
import { type Check, CHECKS } from "../../../modules/pharmacy/checks";
import type { ItemRef } from "../../../modules/pharmacy/pharmacy";
import { cancelAction, cancelRequestAction, handOverAction, issueRequestAction, labelAction, mapAction, type PharmacyFormState, prepareAction, prepareMaterialsAction } from "./actions";
import { formatQtyId } from "../../../modules/import/sheet";
import { CHECK_LABEL, depotLabel, PLAIN_CHECK } from "./labels";
import { ReceiverFields, useTaker } from "./receiver";
import { FIELD_INPUT, FIELD_LABEL, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { FormNotice } from "../../../components/ui/form-notice";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
type Depot = { id: string; name: string; kind: string };
type Action = (p: PharmacyFormState, f: FormData) => Promise<PharmacyFormState>;
// Without `said` the action's own words are read out: what left the shelf and from which batch (N08).
const useSaid = (action: Action, said?: string) => {
  const announce = useAnnounce();
  return useActionState<PharmacyFormState, FormData>(async (p, f) => {
    const r = await action(p, f);
    if (r.ok) announce(said ?? r.ok);
    return r;
  }, {});
};

// Petakan (one unmapped recipe row): the stock item and its quantity per treatment. An item with the name the recipe wrote is offered first, with
// the recipe's own quantity where both count in the same unit; the pharmacist checks and saves it.
const plain = (x: string) => x.trim().replace(/\s+/g, " ").toLowerCase();
export function mapStart(material: string, recipe: { qty: number; unit: string }, items: readonly ItemRef[]): { item: string; qty: string } {
  const same = items.find((x) => plain(x.name) === plain(material));
  return { item: same?.stock_item_id ?? "", qty: same && plain(same.unit) === plain(recipe.unit) ? formatQtyId(recipe.qty) : "" };
}
export function MapForm({ ctx, version, row, material, recipe, items }: { ctx: RenderedContext; version: string; row: number; material: string; recipe: { qty: number; unit: string }; items: ItemRef[] }) {
  const [s, act, pending] = useSaid(mapAction, `${material} sudah dipetakan.`);
  const [open, setOpen] = useState(false);
  const [start] = useState(() => mapStart(material, recipe, items));
  const [item, setItem] = useState(start.item);
  const [qty, setQty] = useState(start.qty);
  const id = useId();
  if (s.ok) return null;
  const opener = <Button type="button" variant="outline" className="justify-self-start" onClick={() => setOpen(true)}>{`Petakan ${material}…`}</Button>;
  if (!open && !s.error) return opener;
  // after a refusal Batal hides the form instead of dropping it: it keeps its key, so a retry replays (HYG-AUDIT-96)
  return (<>
    {!open && opener}
    <form action={act} hidden={!open} key={`m${s.n ?? 0}`} aria-label={`Petakan ${material}`} className="@container grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="version" value={version} /><input type="hidden" name="row" value={row} />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 @min-[22em]:grid-cols-[minmax(0,1fr)_8rem]">
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-i`} className={FIELD_LABEL}>Item stok</label>
          <FormCombobox id={`${id}-i`} name="item" required defaultValue={item} onValueChange={setItem} searchPlaceholder="Cari item stok…">
            <option value="" disabled>Pilih item</option>
            {items.map((x) => <option key={x.stock_item_id} value={x.stock_item_id}>{`${x.name} (${x.unit})`}</option>)}
          </FormCombobox>
        </div>
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-q`} className={FIELD_LABEL}>Per tindakan</label>
          <FormInput id={`${id}-q`} name="qty" lock="none" inputMode="decimal" placeholder="Contoh: 1 atau 0,5" required defaultValue={qty} onChange={(e) => setQty(e.target.value)} />
        </div>
      </div>
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <SubmitButton variant="outline">Simpan Peta</SubmitButton>
        {!pending && <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Batal</Button>}
      </div>
    </form>
  </>);
}

// Siapkan Bahan (treatment): the request from the mapped recipe, issued from the chosen depot to the room depot.
export function PrepareMaterialsForm({ ctx, item, name, depots }: { ctx: RenderedContext; item: string; name: string; depots: Depot[] }) {
  const [s, act] = useSaid(prepareMaterialsAction);
  const [from, setFrom] = useState<string>();
  const id = useId();
  // treatment materials are kept in the gudang: it comes first (the apotek holds products)
  const sources = depots.filter((d) => d.kind !== "ruang").sort((a, b) => Number(b.kind === "gudang") - Number(a.kind === "gudang"));
  if (s.ok) return null;
  return (
    <form action={act} key={`b${s.n ?? 0}`} aria-label={`Siapkan bahan ${name}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="item" value={item} />
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap items-end gap-2">
      <div className="grid min-w-0 max-w-md flex-[1_1_12rem] content-start gap-1">
        <label htmlFor={`${id}-f`} className={FIELD_LABEL}>Keluarkan dari</label>
        <FormSelect id={`${id}-f`} name="from" required defaultValue={from ?? sources[0]?.id ?? ""} onValueChange={setFrom}>
          {sources.map((d) => <option key={d.id} value={d.id}>{depotLabel(d)}</option>)}
        </FormSelect>
      </div>
      <SubmitButton variant="secondary" className="justify-self-start" pendingLabel="Menyiapkan…">Siapkan Bahan</SubmitButton>
      </div>
    </form>
  );
}

// Siapkan (product): the depot to dispense from (default from the database); no stock moves. `main`: the one prominent action of Rincian
// Penyerahan while the item waits.
export function PrepareForm({ ctx, dispensing, name, depots, depot, main }: { ctx: RenderedContext; dispensing: string; name: string; depots: Depot[]; depot: string | null; main?: string }) {
  const [s, act] = useSaid(prepareAction);
  const [from, setFrom] = useState<string>();
  const id = useId();
  const sources = depots.filter((d) => d.kind === "apotek" || d.kind === "gudang");
  if (s.ok) return null;
  return (
    <form action={act} key={`p${s.n ?? 0}`} aria-label={`Siapkan ${name}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="dispensing" value={dispensing} />
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap items-end gap-2">
      <div className="grid min-w-0 max-w-md flex-[1_1_12rem] content-start gap-1">
        <label htmlFor={`${id}-d`} className={FIELD_LABEL}>Ambil dari</label>
        <FormSelect id={`${id}-d`} name="depot" defaultValue={from ?? depot ?? ""} onValueChange={setFrom}>
          {sources.map((d) => <option key={d.id} value={d.id}>{depotLabel(d)}</option>)}
        </FormSelect>
      </div>
      <SubmitButton variant={main ? "default" : "secondary"} className="justify-self-start" pendingLabel="Menyiapkan…">{main ?? "Siapkan"}</SubmitButton>
      </div>
    </form>
  );
}

// The label print (label-print.tsx, a small sticker): the shell and the title stay off the paper (page-scoped, as kasir/tutup/print.tsx).
const LABEL_CSS = `@media print {
  @page { size: 76mm auto; margin: 3mm; }
  [data-slot="sidebar-container"], [data-slot="shell-header"], nav[aria-label="Tab"], [data-slot="page-header"] { display: none !important; }
  [data-collapsed] { display: block !important; background: #fff !important; }
  #konten { padding: 0 !important; }
}`;

// Cetak Etiket: records the print, then the browser prints this page (the label view).
export function LabelForm({ ctx, dispensing, external, printed }: { ctx: RenderedContext; dispensing: string; external: boolean; printed: number }) {
  const [s, act] = useActionState<PharmacyFormState, FormData>(labelAction, {});
  return (
    <form action={act} key={`l${s.n ?? 0}`} aria-label="Cetak etiket" className="grid min-w-0 gap-2 print:hidden">
      <style>{LABEL_CSS}</style>
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="dispensing" value={dispensing} />
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <SubmitButton variant="outline" pendingLabel="Menyiapkan…">{printed > 0 ? "Cetak Ulang Etiket" : external ? "Cetak Etiket Biru" : "Cetak Etiket"}</SubmitButton>
        {s.ok && <Button type="button" variant="outline" onClick={() => window.print()}>Buka Dialog Cetak</Button>}
      </div>
    </form>
  );
}

// Serahkan (CD-19): the seven checks; an unchecked one needs the exception note. One prominent action.
export function HandOverForm({ ctx, dispensing, blocked, needed = CHECKS }: { ctx: RenderedContext; dispensing: string; blocked: string | null; needed?: readonly Check[] }) {
  const [s, act] = useSaid(handOverAction);
  // defaultChecked, not checked (HYG-AUDIT-96): React resets a form after every action, and a refusal now keeps it mounted;
  // React keeps defaultChecked in step with the state, so that reset restores the choice instead of the mount-time one.
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [note, setNote] = useState("");
  const taker = useTaker();
  const id = useId();
  if (s.ok) return <FormNotice answer={s} />;
  const four = needed.length < CHECKS.length; // P17: a cosmetic without a prescription
  const missing = needed.some((c) => !checked[c]);
  return (
    <form action={act} key={`h${s.n ?? 0}`} aria-label="Serahkan" className="grid min-w-0 gap-3 print:hidden">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="dispensing" value={dispensing} /><input type="hidden" name="asked" value={needed.join(" ")} />
      <fieldset className="m-0 grid min-w-0 gap-x-8 gap-y-0 border-0 p-0 @t5/page:grid-cols-2">
        <legend className="mb-1 text-base font-semibold text-foreground">{four ? "Empat cek apoteker" : "Tujuh cek apoteker"}</legend>
        {needed.map((c) => (
          <label key={c} className="flex min-h-[var(--target)] min-w-0 items-center gap-3 py-1 text-sm">
            <input type="checkbox" name={`c:${c}`} defaultChecked={!!checked[c]} onChange={(e) => setChecked({ ...checked, [c]: e.target.checked })} className="size-5 shrink-0 accent-primary" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{(four && PLAIN_CHECK[c]) || CHECK_LABEL[c]}</span>
          </label>
        ))}
      </fieldset>
      <ReceiverFields {...taker} />
      {missing && (
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-n`} className={FIELD_LABEL}>Catatan pengecualian</label>
          <textarea id={`${id}-n`} name="note" rows={2} maxLength={500} defaultValue={note} onChange={(e) => setNote(e.target.value)} placeholder="Tulis alasan pengecualian cek" className={FIELD_TEXTAREA} />
          <p className={hint}>Wajib bila ada cek yang tidak dicentang: tulis alasannya.</p>
        </div>
      )}
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
        {blocked && <p className={`${hint} flex-[1_1_14rem]`}>{`Belum dapat diserahkan: ${blocked}.`}</p>}
        <SubmitButton size="lg" aria-disabled={!!blocked} pendingLabel="Menyerahkan…" className="md:w-auto md:min-w-48">Serahkan</SubmitButton>
      </div>
    </form>
  );
}

export function CancelForm({ ctx, dispensing }: { ctx: RenderedContext; dispensing: string }) {
  const [s, act, pending] = useActionState<PharmacyFormState, FormData>(cancelAction, {});
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const id = useId();
  if (s.ok) return <FormNotice answer={s} />;
  const opener = <Button type="button" variant="ghost" onClick={() => setOpen(true)} className="text-destructive print:hidden">Batalkan Penyerahan…</Button>;
  if (!open && !s.error) return opener;
  // after a refusal Tutup hides the form instead of dropping it: it keeps its key, so a retry replays (HYG-AUDIT-96)
  return (<>
    {!open && opener}
    <form action={act} hidden={!open} key={`c${s.n ?? 0}`} aria-label="Batalkan penyerahan" className="grid min-w-0 flex-[1_1_100%] gap-2 print:hidden">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="dispensing" value={dispensing} />
      <div className="grid min-w-0 content-start gap-1">
        <label htmlFor={`${id}-r`} className={FIELD_LABEL}>Alasan pembatalan</label>
        <input id={`${id}-r`} name="reason" required minLength={3} maxLength={300} defaultValue={reason} onChange={(e) => setReason(e.target.value)} placeholder="Tulis alasan pembatalan" className={input} />
      </div>
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <SubmitButton variant="destructive" pendingLabel="Membatalkan…">Batalkan</SubmitButton>
        {!pending && <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Tutup</Button>}
      </div>
    </form>
  </>);
}

// Permintaan bahan terbuka (HYG-AUDIT-22): Keluarkan the whole request from the chosen depot into its room depot; a
// request from the room may be cancelled after a confirm step (UI-5).
export function IssueRequestForm({ ctx, request, label, depots, cancellable }: { ctx: RenderedContext; request: string; label: string; depots: Depot[]; cancellable: boolean }) {
  const [s, act] = useSaid(issueRequestAction);
  const [from, setFrom] = useState<string>();
  const id = useId();
  const sources = depots.filter((d) => d.kind !== "ruang").sort((a, b) => Number(b.kind === "gudang") - Number(a.kind === "gudang"));
  if (s.ok) return null;
  return (
    <div className="grid min-w-0 gap-2">
      <form action={act} key={`r${s.n ?? 0}`} aria-label={`Keluarkan ${label}`} className="grid min-w-0 gap-2">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="request" value={request} />
        <FormNotice answer={s} />
        {sources.length === 0 && <p className={hint}>Belum ada depot asal yang aktif di cabang ini, jadi bahan belum dapat dikeluarkan.</p>}
        <div className="flex min-w-0 flex-wrap items-end gap-2">
        <div className="grid min-w-0 max-w-md flex-[1_1_12rem] content-start gap-1">
          <label htmlFor={`${id}-f`} className={FIELD_LABEL}>Keluarkan dari</label>
          <FormSelect id={`${id}-f`} name="from" required defaultValue={from ?? sources[0]?.id ?? ""} onValueChange={setFrom}>
            {sources.map((d) => <option key={d.id} value={d.id}>{depotLabel(d)}</option>)}
          </FormSelect>
        </div>
        <SubmitButton variant="secondary" aria-disabled={sources.length === 0} className="justify-self-start" pendingLabel="Mengeluarkan…">Keluarkan</SubmitButton>
        </div>
      </form>
      {cancellable && <CancelRequestForm ctx={ctx} request={request} label={label} />}
    </div>
  );
}
function CancelRequestForm({ ctx, request, label }: { ctx: RenderedContext; request: string; label: string }) {
  const [s, act] = useSaid(cancelRequestAction, `Permintaan ${label} dibatalkan.`);
  const [confirm, setConfirm] = useState(false);
  if (s.ok) return null;
  return (
    <form action={act} key={`q${s.n ?? 0}`} aria-label={`Batalkan permintaan ${label}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="request" value={request} />
      <FormNotice answer={s} />
      {confirm ? (
        <>
          <p className="m-0 [overflow-wrap:anywhere]">{`Batalkan permintaan ${label}? Ruang tindakan perlu meminta ulang bila masih perlu.`}</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button type="button" variant="ghost" onClick={() => setConfirm(false)}>Tidak</Button>
            <SubmitButton variant="destructive" pendingLabel="Membatalkan…">Batalkan Permintaan</SubmitButton>
          </div>
        </>
      ) : (
        <Button type="button" variant="ghost" onClick={() => setConfirm(true)} className="justify-self-start">Batalkan Permintaan</Button>
      )}
    </form>
  );
}
