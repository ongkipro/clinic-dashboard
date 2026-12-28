"use client";
// Kasir forms (UX-12; T-072). Every write form posts its rendered context (HYG-009 B2-1) and a fresh idempotency key
// (remounted after every answer: n). The tender sheet: method chips (unavailable ones say why), the amount, cash
// tendered and change, EDC/transfer details, the manual QRIS reference (HYG-AUDIT-35), the remaining amount in Title 1, one prominent "Terima Rp…".
import { AlertTriangle, Ban, Minus, Plus, ReceiptText, Search, Send, Tag, Trash2, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useId, useMemo, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormSection } from "../../../components/templates/form-page";
import { PersonCell } from "../../../components/templates/person";
import { Button, buttonVariants } from "../../../components/ui/button";
import { Tile } from "../../../components/ui/tile";
import type { TouchUpOption } from "../../../modules/cashier/discounts/free-work";
import type { FormerPrice } from "../../../modules/cashier/kasir/listed-price";
import type { CounterItem, TenderMethod, TenderOption } from "../../../modules/cashier/kasir/kasir";
import type { RenderedContext } from "../../../modules/org/context/context";
import {
  attributeAction, billAction, cancelChargeAction, chargeAction, chargeConsultationAction, exemptConsultationAction, findPatientAction, type FindState, issueAction,
  type KasirFormState, pollAction, receiveAction, receiveDepositAction, refundDepositAction, releaseAdditionAction, takeOffPromoAction, voidAction,
} from "./actions";
import { BILL } from "../jadwal/permintaan-pasien/labels";
import { listable, ListedPriceFields } from "./listed-price-fields";
import { day, dpBack, DP_NOT_IN_DRAWER, rp, thousands, TENDER, TENDER_BLOCKED, when } from "./labels";
import { FormCombobox, FormSelect } from "../../../components/ui/form-select";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FIELD_ERROR, FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { RefusalAlert } from "../../../components/ui/refusal-alert";
import { PAYLATER_PROVIDERS } from "../../../modules/cashier/kasir/tender";
import { CardFields } from "./card-fields";
import { MachineField } from "./machines";
import { chip, MethodChips, TENDER_ICON } from "./method-chips";
import { ConfirmSubmit } from "./confirm";
import { DiscountWhyFields, NO_WHY } from "./discount-why";
import { memberCode, offersFor, PromoOffers } from "./promo-offers";
import type { PromoDue, PromoLost, PromoOffer } from "../../../modules/promo/offers";
import { payWith } from "../../../modules/promo/terms";
import { enterMoves } from "./enter";
import { useKept, useOpener } from "./kept";
import { ProductPicture } from "../../../components/photo";
import { StockMark } from "../../../components/stock-mark";
import { PrintSlip } from "./print-slip";
import { ShortStock } from "./short-stock";
import { Split } from "./split";
import { ProductAdd } from "./product-add";
import { useAnnounce } from "../../../components/ui/announcer";
import { FormNotice } from "../../../components/ui/form-notice";
import { Field } from "../../../components/ui/field";
import { SubmitButton } from "../../../components/ui/submit-button";
import { Key } from "../../../components/ui/form-key";
import { typedAmount } from "../../../lib/form";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const field = "grid min-w-0 content-start gap-2";
// Two columns only where each has room for a full staff name (18rem); the form's own width decides, not the screen's.
const grid2 = "grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] items-start gap-3";
// The payment sheet: two short fields beside each other also in its column (AU-money-5), so Terima needs less scrolling.
const pay2 = "grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,10.5rem),1fr))] items-start gap-3";
const listBox = "m-0 grid min-w-0 list-none divide-y divide-border p-0";
// Label left, value right, as the total of Volum's order page.
const sumLine = "flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 tabular-nums";
const chips = "grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,8rem),1fr))] gap-2";

// ── Jual Cepat: the optional patient (PR-19 "patient optional"; T-072 plan "optional patient search") ────────────
// The search is a POST action (no patient names in the URL); without a pick the sale stays anonymous ("Tanpa pasien").
type Buyer = { id: string; name: string; mrn: string };
function CounterPatient({ ctx, picked, onPick }: { ctx: RenderedContext; picked: Buyer | null; onPick: (p: Buyer | null) => void }) {
  const [s, act, pending] = useActionState<FindState, FormData>(findPatientAction, {});
  const id = useId();
  if (picked) {
    return (
      <div className="grid min-w-0 gap-2">
        <span className={FIELD_LABEL}>Pasien (opsional)</span>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <PersonCell name={picked.name} detail={picked.mrn} />
          <Button type="button" variant="ghost" size="sm" onClick={() => onPick(null)}>Ganti</Button>
        </div>
        <p className={hint}>Tagihan dicatat atas nama pasien ini: bisa dibayar dengan saldo dan direfund.</p>
      </div>
    );
  }
  return (
    <div className="grid min-w-0 gap-2">
      <form action={act} key={`f${s.n ?? 0}`} role="search" aria-label="Cari pasien untuk jual cepat" className="grid min-w-0 gap-2">
        <ContextFields ctx={ctx} />
        <label htmlFor={`${id}-q`} className={FIELD_LABEL}>Pasien (opsional)</label>
        <div className="flex min-w-0 flex-wrap items-start gap-2">
          <FormInput id={`${id}-q`} name="q" defaultValue={s.q ?? ""} placeholder="Nama atau No. RM" className="min-w-0 flex-[1_1_9rem]" aria-describedby={`${id}-h`} />
          <Button type="submit" variant="outline" aria-disabled={pending}><Search aria-hidden="true" /> Cari</Button>
        </div>
        <p id={`${id}-h`} className={hint}>Boleh kosong. Tanpa nama pasien, tagihan tidak bisa dibayar dengan saldo atau direfund.</p>
        <RefusalAlert state={s} />
      </form>
      {s.hits && (s.hits.length === 0 ? <p role="status" className={hint}>Tidak ada pasien yang cocok.</p> : (
        <ul aria-label="Pasien yang cocok" className="m-0 grid min-w-0 list-none divide-y divide-border rounded-lg border border-border p-0">
          {s.hits.map((h) => (
            <li key={h.id}>
              <button type="button" className="flex min-h-[var(--target)] w-full min-w-0 cursor-pointer items-center rounded-lg px-3 py-2 hover:bg-accent active:bg-pressed" onClick={() => onPick({ id: h.id, name: h.name ?? "Pasien", mrn: h.mrn })}>
                <PersonCell name={h.name ?? "Pasien"} detail={h.mrn} />
              </button>
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}

// The products as Volum's POS shows them: one press adds one. `finder`: the server's search, when the list is not complete.
function ProductTiles({ options, finder, cari, chosen, onAdd }: { options: CounterItem[]; finder?: React.ReactNode; cari?: string; chosen: Map<string, number>; onAdd: (o: CounterItem) => void }) {
  const [q, setQ] = useState("");
  const find = q.trim().toLocaleLowerCase("id");
  // 0388: a scanner types the barcode and presses Enter. One exact match goes on the bill and the box is ready for the next one.
  const box = useRef<HTMLDivElement>(null);
  const asked = useRef<string | null>(null); // a barcode the server is looking for (more products than the list holds)
  const scanned = (text: string) => options.find((o) => o.barcode && o.barcode === text.trim().toUpperCase());
  const again = () => box.current?.querySelector<HTMLInputElement>("input[type=search]")?.select();
  useEffect(() => {
    if (!asked.current || asked.current !== cari) return;
    asked.current = null;
    const hit = options.find((o) => o.barcode && o.barcode === cari.toUpperCase());
    if (hit) onAdd(hit);
    box.current?.querySelector<HTMLInputElement>("input[type=search]")?.select();
  }, [cari, options, onAdd]);
  const shown = find ? options.filter((o) => `${o.name} ${o.code} ${o.barcode ?? ""}`.toLocaleLowerCase("id").includes(find)) : options;
  return (
    <FormSection title="Produk" description="Ketuk produk untuk menambahkannya ke tagihan. Produk diserahkan setelah dibayar." stacked>
      <div ref={box} className="grid min-w-0" onSubmitCapture={(e) => {
        const text = String(new FormData(e.target as HTMLFormElement).get("cari") ?? "").trim();
        const hit = scanned(text);
        if (!hit) { asked.current = text || null; return; }
        e.preventDefault();
        e.stopPropagation();
        onAdd(hit);
        again();
      }}>
        {finder ?? <FormInput type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari produk" placeholder="Nama atau kode" className="min-[700px]:max-w-80"
          onKeyDown={(e) => {
            const hit = e.key === "Enter" ? scanned(e.currentTarget.value) : undefined;
            if (!hit) return;
            e.preventDefault();
            onAdd(hit);
            setQ("");
          }} />}
      </div>
      {shown.length === 0 ? (
        <p role="status" className="m-0 py-6 text-center text-sm text-muted-foreground">{`Tidak ada produk yang cocok dengan "${cari ?? q.trim()}".`}</p>
      ) : (
        <ul aria-label="Produk" className="m-0 grid min-w-0 list-none grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-3 p-0">
          {shown.map((o) => (
            <li key={o.item_id} className="@container/tile min-w-0">
              <button type="button" onClick={() => onAdd(o)}
                className="group/tile flex h-full min-h-[var(--target)] w-full min-w-0 cursor-pointer items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2.5 text-left transition-colors hover:bg-accent active:bg-pressed active:duration-0">
                <ProductPicture file={o.photo} className="hidden @[11rem]/tile:grid" />{/* with very large text on a phone the name needs the room */}
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="text-sm font-medium text-foreground [overflow-wrap:anywhere]"><span className="sr-only">Tambah </span>{o.name}</span>{" "}
                  <span className="text-xs tabular-nums text-muted-foreground">{o.price == null ? "Harga belum ada" : rp(o.price)}</span>
                  <StockMark stock={o.stock} />
                  {o.ended && <span className="text-xs text-destructive">Izin edar berakhir</span>}
                </span>
                <span aria-hidden="true" className={`grid size-7 shrink-0 place-items-center rounded-full border text-xs font-medium tabular-nums [&_svg]:size-4 ${chosen.has(o.item_id) ? "border-transparent bg-tint-select text-tint-ink forced-colors:border-[Highlight]" : "border-border"}`}>
                  {chosen.get(o.item_id) ?? <Plus />}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </FormSection>
  );
}

// ── Buat Tagihan / Jual Cepat: lines (item, quantity), removable; issue in one step ──────────────────────────────
// plan_item_id: an approved addition (E1-05), billed at its approved quantity on its own tagihan. dispensing_id: a waiting medicine (P03), billed at the
// quantity of the prescription.
const endDay = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
type LineOpt = { stock?: { free: number; unit: string } | null; item_id: string; name: string; price: number | null; ended?: string | null; price_today?: number | null; kind?: string; selection_item_id?: string | null; plan_item_id?: string | null; dispensing_id?: string | null };
/** A second bill for one request of the Halaman Pasien (0656): said clearly, never refused in silence. It stands inside the form of the bill. */
function RequestBilled({ bill, later }: NonNullable<KasirFormState["billed"]>) {
  return (
    <div role="alert" className="grid min-w-0 gap-3 rounded-lg border border-warning/40 bg-warning-soft p-3">
      <div className="grid min-w-0 gap-1 text-sm [overflow-wrap:anywhere]">
        <p className="m-0 font-medium">Permintaan ini sudah punya tagihan</p>
        <p className="m-0"><Link href={`/kasir/${bill.id}`} prefetch={false} className="inline-flex min-h-[var(--target)] items-center font-medium text-tint-ink underline underline-offset-4">{bill.number}</Link>{` · ${BILL[bill.state].label}`}</p>
        <p className="m-0 text-xs text-muted-foreground">Tagihan baru belum dibuat. Buat tagihan kedua hanya bila pasien memang membeli lagi.</p>
      </div>
      {later && <input type="hidden" name="later" value={later} />}
      <div><SubmitButton name="seen" value={bill.id ?? ""} variant="outline" pendingLabel="Memproses…">Tetap Buat Tagihan Kedua</SubmitButton></div>
    </div>
  );
}

// Both forms are Volum's two columns: what is sold at the left, the total and the one button at the right. `second`: the page has its main
// button elsewhere.
export function IssueForm({ ctx, branch, visit, patient, initial, options, label, finder, cari, second = false, products = false, buyer: asked = null, request, touchUps = [], former = {}, offers = [], undo = [], packaged = {}, tz }: {
  tz: string;
  ctx: RenderedContext; branch: string | null; visit?: string; patient?: string | null; initial: (LineOpt & { quantity: number })[]; options?: CounterItem[]; label: string;
  /** Jual Cepat for a request of the Halaman Pasien (0654): who asked, and the request the bill is noted at (0656) */ buyer?: Buyer | null; request?: string;
  finder?: React.ReactNode; cari?: string; second?: boolean; /** MW-12: a visit bill that may take a product nobody chose yet */ products?: boolean; touchUps?: TouchUpOption[]; /** per item the lower prices it had (P09) */ former?: Record<string, FormerPrice[]>; /** the promo codes that run here today */ offers?: PromoOffer[];
  /** treatments with Tidak Jadi on this page: that is kept, a row taken off here is not */ undo?: string[]; /** treatments chosen more than once while a package holds them: item to package */ packaged?: Record<string, string>;
}) {
  const [s, act] = useActionState<KasirFormState, FormData>(issueAction, {});
  // a selection row keeps its link only at its selected quantity (T-105 G-Q4 S1); an edited quantity bills the row unlinked.
  // The discount and promo code live here too: React resets the form after every answer, and a refusal must not drop them.
  const fresh = { disc: "", promo: "", more: false, why: NO_WHY, listed: "", listedNote: "" };
  const [rows, setRows] = useState(() => initial.map((l, i) => ({ ...l, k: i, sq: l.quantity, ...fresh, promo: memberCode(offers ?? [], l.item_id) })));
  const patch = (k: number, p: Partial<(typeof rows)[number]>) => setRows((x) => x.map((y) => (y.k === k ? { ...y, ...p } : y)));
  // Jual Cepat only: the optional patient picked by the search above the lines (a visit bill names its patient itself).
  const [buyer, setBuyer] = useState<Buyer | null>(asked);
  const id = useId();
  const unit = (r: (typeof rows)[number]) => (r.listed ? Number(r.listed) : r.price);
  const total = rows.reduce((t, r) => t + (unit(r) ?? 0) * r.quantity, 0);
  // for the terms of a promo code; a row without a kind (an approved addition) is a treatment
  const billFor = (r: (typeof rows)[number]) => ({ total, treatments: rows.reduce((t, x) => t + ((x.kind ?? (x.dispensing_id ? "product" : "service")) === "service" ? x.quantity : 0), 0),
    item: r.item_id, price: r.price, quantity: r.quantity, others: rows.filter((x) => x.k !== r.k).map((x) => x.item_id) });
  const tooMuch = (r: (typeof rows)[number]) => r.price != null && typedAmount(r.disc) > r.price * r.quantity; // the server refuses it as well
  const reduced = rows.some((r) => typedAmount(r.disc) > 0 || r.promo !== "");
  const counter = !visit;
  const add = (o: CounterItem) => setRows((x) => (x.some((y) => y.item_id === o.item_id) ? x.map((y) => (y.item_id === o.item_id ? { ...y, quantity: y.quantity + 1 } : y))
    : [...x, { item_id: o.item_id, name: o.name, price: o.price, ended: o.ended, stock: o.stock, kind: "product", quantity: 1, k: Date.now(), sq: 1, ...fresh }]));
  const fixed = (r: LineOpt) => !!(r.plan_item_id || r.dispensing_id);
  // a smaller number here would bill the treatment and still not use the package: the session follows the choice, not this bill
  const held = (r: LineOpt) => r.kind === "service" && packaged[r.item_id] || null;
  const locked = (r: LineOpt) => fixed(r) || !!held(r);
  const addOne = (o: CounterItem) => {
    const has = rows.find((r) => r.item_id === o.item_id);
    if (has) return fixed(has) ? `${o.name} sudah ada di tagihan ini.` : `${o.name} sudah ada di tagihan ini. Ubah jumlahnya di daftar.`;
    add(o);
    return null;
  };
  const list = rows.length === 0 ? (
    <div className="grid justify-items-center gap-2 py-6 text-center text-sm text-muted-foreground">
      <Tile icon={ReceiptText} subject="care" size="lg" />
      <p className="m-0">{counter ? "Belum ada produk dipilih." : "Tidak ada item untuk ditagih."}</p>
    </div>
  ) : (
    <ul aria-label="Item" className={listBox}>
      {rows.map((r, i) => (
        <li key={r.k} className="grid min-w-0 gap-2 py-3 first:pt-0 last:pb-0">
          <input type="hidden" name={`item:${i}`} value={r.item_id} />
          {r.selection_item_id && r.quantity === r.sq && <input type="hidden" name={`sel:${i}`} value={r.selection_item_id} />}
          {r.plan_item_id && <input type="hidden" name={`plan:${i}`} value={r.plan_item_id} />}
          {r.dispensing_id && <input type="hidden" name={`rx:${i}`} value={r.dispensing_id} />}
          {/* The quantity goes under the name when the name needs the width (390 px, 200 % text). */}
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
            <div className="grid min-w-0 flex-[1_1_13rem] gap-0.5">
              <span className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{r.name}</span>
              <span className={`${hint} tabular-nums`}>{r.price == null ? "Harga belum ada" : `${rp(unit(r) ?? 0)} × ${r.quantity}`}</span>
              <StockMark stock={r.stock} />
              {r.ended && <span className="text-xs text-destructive [overflow-wrap:anywhere]">{`Izin edar berakhir ${endDay(r.ended)}. Tanyakan apoteker dulu sebelum menjualnya.`}</span>}
              {r.listed && r.price != null && <span className={hint}>{`Harga lama di daftar. Harga sekarang ${rp(r.price_today ?? r.price)}.`}</span>}
              {held(r) && <span className={hint}>{`Jumlah mengikuti pilihan pasien. Mengubahnya di tagihan tidak memakai sesi ${held(r)}: tandai Tidak Jadi, lalu minta dokter menambah tindakan ini 1 kali.`}</span>}
              {!counter && r.quantity !== r.sq && (r.selection_item_id || r.kind === "service") && <span role="status" className="text-xs text-warning [overflow-wrap:anywhere]">{`Pasien memilih ${r.sq}. Tagihan ini memakai jumlah yang Anda ubah.`}</span>}
              {r.price_today != null && !r.listed && <span className={hint}>{`Harga saat pasien memesan. Sekarang ${rp(r.price_today)}.`}</span>}
            </div>
            <div className="flex min-w-0 flex-[0_1_auto] flex-wrap items-center gap-2 max-[699px]:basis-full">
              <div className="flex shrink-0 items-center gap-1">
                {!locked(r) && <Button type="button" variant="outline" size="icon-sm" aria-label={`Kurangi jumlah ${r.name}`} disabled={r.quantity <= 1} onClick={() => patch(r.k, { quantity: Math.max(1, r.quantity - 1) })}><Minus aria-hidden="true" /></Button>}
                <FormInput name={`qty:${i}`} lock="digits" aria-label={`Jumlah ${r.name}`} value={r.quantity} placeholder="1" readOnly={locked(r)}
                  onChange={(e) => { if (!e.target.value.startsWith("-")) patch(r.k, { quantity: Math.max(1, Math.min(99999, typedAmount(e.target.value) || 1)) }); }}
                  className={`w-[3.75rem] px-1 text-center tabular-nums ${locked(r) ? "border-border bg-muted text-muted-foreground shadow-none" : ""}`} />
                {!locked(r) && <Button type="button" variant="outline" size="icon-sm" aria-label={`Tambah jumlah ${r.name}`} disabled={r.quantity >= 99999} onClick={() => patch(r.k, { quantity: r.quantity + 1 })}><Plus aria-hidden="true" /></Button>}
              </div>
              <span className="ml-auto min-w-[6.5rem] text-right text-sm font-medium tabular-nums">{r.price == null ? "" : rp((unit(r) ?? 0) * r.quantity)}</span>
              {undo.includes(r.name) && r.kind === "service" ? <span className={hint}>Tidak jadi? Tandai di Tindakan yang dipilih.</span>
                // chosen, prescribed or approved: off this bill it waits on this page for the next one, so it is not deleted
                : r.selection_item_id || fixed(r) ? <Button type="button" variant="outline" size="sm" aria-label={`Tagih nanti ${r.name}`} onClick={() => setRows((x) => x.filter((y) => y.k !== r.k))}>Tagih Nanti</Button>
                : <Button type="button" variant="ghost" size="icon-sm" className="text-destructive" aria-label={`Hapus ${r.name}`} onClick={() => setRows((x) => x.filter((y) => y.k !== r.k))}><Trash2 aria-hidden="true" /></Button>}
            </div>
          </div>
          {/* q-market-2: the codes of this item are tapped, not typed; one kind of price cut per row, so a manual discount hides them. */}
          {!r.listed && typedAmount(r.disc) === 0 && <PromoOffers name={r.name} offers={offersFor(offers, r.item_id)} bill={billFor(r)} chosen={r.promo} onPick={(promo) => patch(r.k, { promo })} />}
          {/* E1-02: a manual discount (SET-12 limit of the role; over it waits in Persetujuan) or a promo code, one of the two per row.
              Rare at the counter, so behind a button; a row with a value keeps its fields open. */}
          {r.more || r.disc || r.listed || (r.promo && !offersFor(offers, r.item_id).some((o) => o.code === r.promo)) ? (
            <div className="flex w-full min-w-0 flex-wrap items-end gap-3">
              {!r.listed && <label className={`${field} flex-[1_1_7rem] min-[700px]:max-w-[12rem]`}>
                <span className="text-xs text-muted-foreground" aria-hidden="true">Diskon (Rp)</span>
                <FormInput name={`disc:${i}`} lock="rupiah" aria-invalid={tooMuch(r) || undefined} aria-describedby={tooMuch(r) ? `${id}-d${i}` : undefined} aria-label={`Diskon ${r.name}`} placeholder="0" value={r.disc}
                  onChange={(e) => patch(r.k, { disc: e.target.value, more: true, ...(typedAmount(e.target.value) > 0 ? { promo: "" } : {}) })} className="text-right tabular-nums" />
              </label>}
              {!r.listed && <label className={`${field} flex-[1_1_7rem] min-[700px]:max-w-[12rem]`}>
                <span className="text-xs text-muted-foreground" aria-hidden="true">Kode promo</span>
                <FormInput name={`promo:${i}`} lock="uppercaseCode" maxLength={32} aria-label={`Kode promo ${r.name}`} placeholder="MEMBER10" value={r.promo}
                  onChange={(e) => patch(r.k, { promo: e.target.value, more: true })} />
              </label>}
              {tooMuch(r) && <p id={`${id}-d${i}`} role="status" className={`${FIELD_ERROR} basis-full`}><TriangleAlert aria-hidden="true" className="absolute top-px left-0 size-3.5" />{`Diskon paling banyak ${rp(r.price! * r.quantity)}, harga baris ini.`}</p>}
              {typedAmount(r.disc) > 0 && (
                <div className="min-w-0 basis-full">
                  <DiscountWhyFields tz={tz} i={i} name={r.name} why={r.why} wrong={s.fields} full={r.price != null && typedAmount(r.disc) === r.price * r.quantity} visit={!counter} originals={touchUps}
                    onChange={(p) => patch(r.k, { why: { ...r.why, ...p } })} />
                </div>
              )}
              {listable(former[r.item_id], r.price).length > 0 && (
                <ListedPriceFields tz={tz} i={i} name={r.name} options={listable(former[r.item_id], r.price)} price={r.listed} note={r.listedNote}
                  onChange={(p) => patch(r.k, { ...p, more: true, ...(p.listed ? { disc: "", promo: "" } : {}) })} />
              )}
            </div>
          ) : (
            <>
            {r.promo && <input type="hidden" name={`promo:${i}`} value={r.promo} />}
            {!r.promo && <Button type="button" variant="ghost" size="sm" className="-ml-2.5 justify-self-start text-muted-foreground" aria-label={`${listable(former[r.item_id], r.price).length > 0 ? "Tambah diskon, promo, atau harga lama" : "Tambah diskon atau promo"} untuk ${r.name}`} onClick={() => patch(r.k, { more: true })}><Tag aria-hidden="true" /> {listable(former[r.item_id], r.price).length > 0 ? "Tambah diskon, promo, atau harga lama" : "Tambah diskon atau promo"}</Button>}
            </>
          )}
        </li>
      ))}
    </ul>
  );
  const asksSecond = !!s.billed && rows.length > 0;
  const end = (
    <>
      {rows.length > 0 && (
        <div className={`grid min-w-0 gap-2 ${counter ? "border-t border-border pt-4" : ""}`}>
          <p className={`m-0 ${sumLine}`}><span className="text-sm font-medium">{reduced ? "Total sebelum diskon" : "Total"}</span> <span className="text-xl font-bold">{rp(total)}</span></p>
          <p className={hint}>
            Harga dikunci saat tagihan diterbitkan.
            {rows.some((r) => r.more) && " Pilih satu untuk tiap baris: diskon atau kode promo. Diskon di atas batas Anda menunggu persetujuan, dan baris itu belum bisa dibayar."}
          </p>
        </div>
      )}
      <FormNotice answer={s} />
      {asksSecond && <RequestBilled {...s.billed!} />}
      {s.short && <ShortStock key={`s${s.n ?? 0}-${s.short.map((x) => x.itemId).join()}`} short={s.short} patient={patient ?? buyer?.id ?? null} onDrop={(ids) => setRows((x) => x.filter((r) => !ids.includes(r.item_id)))} />}
      {/* while it asks about a second bill, its own button is the only one that makes one */}
      {!asksSecond && <div className="grid min-w-0 gap-2">
        <SubmitButton variant={second ? "outline" : "default"} pendingLabel="Memproses…" aria-disabled={rows.length === 0} aria-describedby={rows.length === 0 ? `${id}-why` : undefined} className="w-full">Terbitkan Tagihan</SubmitButton>
        {rows.length === 0 && (
          <p id={`${id}-why`} className={hint}>
            {counter ? "Tambah produk dulu untuk menerbitkan tagihan." : initial.length > 0 ? "Semua item sudah dihapus. Muat ulang halaman untuk memulihkannya." : products ? "Pasien belum memilih tindakan atau produk. Tambah produk bila pasien mau membeli." : "Pasien belum memilih tindakan atau produk di kunjungan ini."}
          </p>
        )}
      </div>}
    </>
  );
  const hidden = (
    <>
      <ContextFields ctx={ctx} /><Key />
      {branch && <input type="hidden" name="branch" value={branch} />}
      {visit && <input type="hidden" name="visit" value={visit} />}
      {request && <input type="hidden" name="request" value={request} />}
      {(patient || buyer) && <input type="hidden" name="patient" value={patient ?? buyer!.id} />}
    </>
  );
  if (!counter) {
    return (
      <form action={act} key={`i${s.n ?? 0}`} aria-label={label} className="min-w-0">
        {hidden}
        <Split side={<FormSection title="Ringkasan" stacked>{end}</FormSection>}>
          <FormSection title={initial.some((l) => l.plan_item_id) ? "Tindakan tambahan yang ditagih" : "Item"} description={`${rows.length} item akan ditagih.`} stacked>{list}{products && <ProductAdd branch={branch} onAdd={addOne} />}</FormSection>
        </Split>
      </form>
    );
  }
  const count = rows.reduce((t, r) => t + r.quantity, 0);
  return (
    <Split side={(
      <div id="tagihan-baru" className="min-w-0 scroll-mt-20 @t3/page:sticky @t3/page:top-[72px]">
        <FormSection title="Tagihan baru" stacked>
          <CounterPatient ctx={ctx} picked={buyer} onPick={setBuyer} />
          <form action={act} key={`i${s.n ?? 0}`} aria-label={label} className="grid min-w-0 gap-4 border-t border-border pt-4">
            {hidden}{list}{end}
          </form>
        </FormSection>
      </div>
    )}>
      <ProductTiles options={options ?? []} finder={finder} cari={cari} chosen={new Map(rows.map((r) => [r.item_id, r.quantity]))} onAdd={add} />
      {/* One column: the bill is below the products, so what is chosen stays in view with the way to it (Volum's POS on a phone). */}
      {count > 0 && (
        <a href="#tagihan-baru" className="sticky bottom-[calc(60px+0.75rem+env(safe-area-inset-bottom))] z-10 flex min-h-[44px] min-w-0 flex-wrap items-center justify-between gap-x-4 rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground no-underline shadow-md min-[700px]:bottom-4 @t3/page:hidden">
          <span className="tabular-nums">{`${count} produk · ${rp(total)}`}</span>
          <span className="text-primary">Lihat tagihan</span>
        </a>
      )}
    </Split>
  );
}

// ── Terima: the tender sheet ───────────────────────────────────────────────────────────────────────────────────
const LOST: Record<string, string> = { promo_with_item: "item pasangannya dibatalkan", promo_min_items: "jumlah tindakannya sudah kurang" };
// d: the EDC, transfer and QRIS details of the row, kept here so a refusal does not empty them (React resets the form after every answer).
type Row = { k: number; method: TenderMethod; amount: string; tendered: string; d: Record<string, string> };
export function TenderSheet({ ctx, invoice, outstanding, tenders: given, patient, due = [], lost = [], minDp = 0, balance = null, platforms = [], course = false, anonymous = false }: {
  /** a sale without a patient: no balance to pay from */ anonymous?: boolean;
  /** MF-6: the voucher platforms that are on */ platforms?: string[];
  ctx: RenderedContext; invoice: string; outstanding: number; tenders: TenderOption[]; patient: string | null; /** a package sale: all sessions can be scheduled at once (FF-8) */ course?: boolean; /** promo codes that ask for a payment of their own */ due?: PromoDue[]; /** codes whose terms no longer hold: nothing can be paid until they are off */ lost?: PromoLost[]; /** the least first payment of a package; 0: none */ minDp?: number; /** what the patient has left in the clinic; null: not known here */ balance?: number | null;
}) {
  const [s, act] = useActionState<KasirFormState, FormData>(receiveAction, {});
  // QRIS, VA and link are charges through the port (PortPanel), never a Terima row: the sheet names them only while the clinic has one that works (AU-money-16).
  const PORT = ["qris", "va", "payment_link"];
  const tenders = given.filter((t) => !PORT.includes(t.method));
  const online = given.filter((t) => PORT.includes(t.method) && t.available).map((t) => TENDER[t.method]);
  const avail = tenders.filter((t) => t.available).map((t) => t.method);
  const asked = due[0] && (due[0].pay_method === "qris" ? "qris_manual" : due[0].pay_method); // q-market-2: the sheet opens with the way the code asks for
  const [rows, setRows] = useState<Row[]>(() => {
    // MF-6: a voucher pays the item of its offer; what else is on the bill is paid beside it
    const vouchers = avail.includes("voucher") ? due.filter((x) => x.pay_method === "voucher") : [];
    if (vouchers.length) {
      const own = vouchers.slice(0, 5).map((x, i): Row => ({ k: i, method: "voucher", amount: thousands(Math.min(x.amount, outstanding)), tendered: "", d: { provider: x.pay_bank ?? "" } }));
      const rest = outstanding - own.reduce((t, r) => t + typedAmount(r.amount), 0);
      return rest > 0 ? [...own, { k: own.length, method: avail[0], amount: thousands(rest), tendered: "", d: {} }] : own;
    }
    return [{ k: 0, method: asked && avail.includes(asked) ? asked : avail[0] ?? "cash", amount: thousands(outstanding), tendered: "", d: (asked === "edc" && due[0].pay_bank ? { bank: due[0].pay_bank } : {}) as Row["d"] }];
  });
  // The receipt panel stays until it is put away: after a part payment "Terima Sisa" opens the sheet again for the rest.
  const [seen, setSeen] = useState<string | null>(null);
  const receipt = s.receipt && s.receipt !== seen ? s.receipt : null;
  const err = s.fields ?? {};
  const sum = useMemo(() => rows.reduce((t, r) => t + typedAmount(r.amount), 0), [rows]);
  const remaining = Math.max(0, outstanding - sum);
  const short = balance !== null && rows.reduce((t, r) => t + (r.method === "balance" ? typedAmount(r.amount) : 0), 0) > balance; // more than the balance holds
  // Stays mounted after the page revalidates (fully paid): the receipt panel of this Terima, else nothing.
  if (!receipt && outstanding === 0) return null;
  if (receipt) {
    return (
      <section aria-label="Pembayaran diterima" className="grid w-full min-w-0 gap-4 rounded-[var(--radius-group)] border border-border bg-card p-[16px] min-[700px]:p-[24px]">
        <FormNotice answer={s} />
        {s.change ? <p className="m-0 text-2xl font-bold tabular-nums">{`Kembalian ${rp(s.change)}`}</p> : null}
        {s.taken && (
          <p className="m-0 max-w-prose text-sm text-muted-foreground">
            {`Shift Anda dibuka otomatis dan melanjutkan laci ${s.taken.from ? s.taken.from : "shift sebelumnya"} dengan modal awal ${rp(s.taken.amount)}. Cocokkan uangnya di laci. `}
            <Link href={`/kasir/tutup/${s.taken.shift}`} className="font-medium text-primary underline underline-offset-2">Lihat Shift</Link>
          </p>
        )}
        {s.opened && (
          <p className="m-0 max-w-prose text-sm text-muted-foreground">
            {`Pembayaran ini membuka shift atas nama Anda dengan modal awal ${rp(s.opened.amount)}. Hitung lacinya dan tutup shift ini setelah selesai. `}
            <Link href={`/kasir/tutup/${s.opened.shift}`} className="font-medium text-primary underline underline-offset-2">Lihat Shift</Link>
          </p>
        )}
        <div className="flex min-w-0 flex-wrap gap-2">
          {outstanding > 0 && (
            <Button type="button" onClick={() => { setSeen(receipt); setRows([{ k: Date.now(), method: avail[0] ?? "cash", amount: thousands(outstanding), tendered: "", d: {} }]); }}>
              {`Terima Sisa ${rp(outstanding)}`}
            </Button>
          )}
          <PrintSlip receipt={receipt} main={outstanding === 0} />
          <Link href={`/kasir/struk/${receipt}`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Lihat Struk</Link>
          <a href={`/kasir/struk/${receipt}/pdf`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Buka PDF Struk</a>
          {/* 19:111 "setelah bayar: struk, saran janji berikutnya": the booking page opens with this patient prefilled. */}
          {patient && <Link href={`/jadwal/baru?${new URLSearchParams({ pasien: patient })}`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Buat Janji Berikutnya</Link>}
          {patient && course && <Link href={`/jadwal/rangkaian?${new URLSearchParams({ pasien: patient })}`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Jadwalkan Rangkaian</Link>}
        </div>
      </section>
    );
  }
  const next = avail.find((m) => m !== "cash" || !rows.some((y) => y.method === "cash")); // cash fits on one row only
  const set = (k: number, p: Partial<Row>) => setRows((x) => x.map((r) => (r.k === k ? { ...r, ...p } : r)));
  const detail = (r: Row, key: string) => ({ value: r.d[key] ?? "", onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(r.k, { d: { ...r.d, [key]: e.target.value } }) });
  // One line per reason, with every method it closes.
  const reason = (t: (typeof tenders)[number]) => (t.available ? null : anonymous && t.blocked === "balance" ? "Hanya untuk tagihan dengan nama pasien" : TENDER_BLOCKED[t.blocked ?? ""] ?? TENDER_BLOCKED.method_disabled);
  const blocked = [...new Set(tenders.map(reason))].filter((x) => x !== null);
  return (
    <form action={act} key={`t${s.n ?? 0}`} aria-label="Terima pembayaran" onKeyDown={enterMoves} className="min-w-0">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="invoice" value={invoice} /><input type="hidden" name="left" value={outstanding} />
      <FormSection title="Terima Pembayaran" description="Pilih cara bayar, lalu isi jumlah yang diterima." stacked foot={(
        <div className="grid min-w-0 gap-3">
          <p className={`m-0 text-sm ${sumLine}`}>
            <span className="text-muted-foreground">Sisa setelah pembayaran ini</span> <span className="font-semibold" aria-live="polite">{rp(remaining)}</span>
          </p>
          {(s.error || !s.receipt) && <FormNotice answer={s} />}
          <SubmitButton pendingLabel="Memproses…" aria-disabled={sum < 1 || sum > outstanding || short || lost.length > 0} className="w-full">{`Terima ${rp(sum)}`}</SubmitButton>
          {sum > outstanding && <p role="alert" className="m-0 text-sm text-destructive">Jumlahnya melebihi sisa tagihan.</p>}
          {short && <p role="alert" className="m-0 text-sm text-destructive">{`Saldo pasien ${rp(balance!)}. Kurangi jumlahnya, sisanya lewat Bagi Pembayaran.`}</p>}
          {sum < 1 && <p className={hint}>Isi jumlah yang diterima dulu.</p>}
        </div>
      )}>
      {lost.map((x) => (
        <p key={x.line_id} role="alert" className="m-0 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm [overflow-wrap:anywhere]">
          {`Syarat kode ${x.code} tidak terpenuhi lagi: ${LOST[x.lost] ?? "item lain di tagihan ini dibatalkan"}. Lepas kodenya di bagian Kode promo, lalu terima pembayaran.`}
        </p>
      ))}
      {due.map((x) => (
        <p key={x.line_id} role="note" className="m-0 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm [overflow-wrap:anywhere]">
          {`Kode ${x.code} berlaku bila dibayar dengan ${payWith(x)}, sekaligus minimal ${rp(Math.min(x.amount, Math.max(outstanding, 1)))}. Kalau pasien memilih cara lain, lepas dulu kodenya.`}
        </p>
      ))}
      {minDp > 0 && <p role="note" className="m-0 text-sm tabular-nums">{minDp >= outstanding ? "Paket ini dibayar penuh sekaligus." : `Pembayaran pertama paket minimal ${rp(minDp)}. Sisanya boleh dicicil.`}</p>}
      {(balance ?? 0) > 0 && <p role="note" className="m-0 text-sm tabular-nums">{`Pasien punya saldo ${rp(balance!)}. Pilih Saldo untuk memakainya.`}</p>}
      {rows.map((r, i) => (
        <fieldset key={r.k} className={`m-0 grid min-w-0 gap-4 border-0 border-border p-0 ${i > 0 ? "border-t pt-4" : ""}`}>
          <legend className="sr-only">{`Metode ${i + 1}`}</legend>
          <input type="hidden" name={`m:${i}`} value={r.method} />
          <MethodChips label={`Metode bayar ${i + 1}`} methods={tenders} value={r.method}
            onPick={(method) => set(r.k, { method, d: {}, tendered: "", ...(method === "balance" && balance !== null && typedAmount(r.amount) > balance ? { amount: thousands(balance) } : {}) })} />
          <div className={pay2}>
            <Field label={r.method === "cash" ? "Dibayar tunai" : `Jumlah ${TENDER[r.method]}`} error={err[`a:${i}`]}>
              {(c) => <FormInput {...c} lock="rupiah" name={`a:${i}`} value={r.amount} placeholder="Contoh: 250.000" className="tabular-nums" onChange={(e) => set(r.k, { amount: e.target.value })} />}
            </Field>
            {r.method === "cash" && (
              <Field label="Uang diterima dari pasien" error={err[`t:${i}`]}
                help={typedAmount(r.tendered) > typedAmount(r.amount) ? <span className="tabular-nums">{`Kembalian ${rp(typedAmount(r.tendered) - typedAmount(r.amount))}`}</span> : r.tendered === "" ? "Kosongkan jika uang pas." : undefined}>
                {(c) => <FormInput {...c} lock="rupiah" name={`t:${i}`} value={r.tendered} placeholder={r.amount} className="tabular-nums" onChange={(e) => set(r.k, { tendered: e.target.value })} />}
              </Field>
            )}
            {r.method === "edc" && (
              <>
                <CardFields prefix={`d:${i}:`} value={r.d} onChange={(d) => set(r.k, { d })} />
                <Field label="Bank">{(c) => <FormInput {...c} lock="letters" name={`d:${i}:bank`} {...detail(r, "bank")} placeholder="Contoh: BCA" />}</Field>
                <Field label="Nomor trace">{(c) => <FormInput {...c} lock="digitCode" name={`d:${i}:trace`} {...detail(r, "trace")} placeholder="Contoh: 000123" />}</Field>
                <Field label="Kode approval">{(c) => <FormInput {...c} lock="uppercaseCode" name={`d:${i}:approval_code`} {...detail(r, "approval_code")} placeholder="Contoh: 123456" />}</Field>
              </>
            )}
            {r.method === "transfer" && (
              <>
                <Field label="Bank">{(c) => <FormInput {...c} lock="letters" name={`d:${i}:bank`} {...detail(r, "bank")} placeholder="Contoh: BCA" />}</Field>
                <Field label="Referensi">{(c) => <FormInput {...c} name={`d:${i}:reference`} {...detail(r, "reference")} maxLength={60} placeholder="Masukkan nomor referensi transfer" />}</Field>
              </>
            )}
            {r.method === "qris_manual" && (
              // HYG-AUDIT-35: static QRIS confirmed in the merchant app; the reference is required and pays once.
              <>
              <MachineField kind="qris" name={`d:${i}:machine`} value={r.d.machine ?? ""} onChange={(v) => set(r.k, { d: { ...r.d, machine: v } })} />
              <Field label="Nomor referensi QRIS" help="RRN atau ID transaksi dari aplikasi bank/e-wallet, setelah dana masuk." error={err[`d:${i}:reference`]}>
                {(c) => <FormInput {...c} lock="uppercaseCode" name={`d:${i}:reference`} {...detail(r, "reference")} required minLength={6} maxLength={60} placeholder="Contoh: 412345678901" />}
              </Field>
              </>
            )}
            {r.method === "voucher" && (
              <>
                <Field label="Platform" error={err[`d:${i}:provider`]}>
                  {(c) => (
                    <FormSelect {...c} name={`d:${i}:provider`} value={r.d.provider ?? ""} onChange={(e) => set(r.k, { d: { ...r.d, provider: e.target.value } })}>
                      <option value="">Pilih platform</option>
                      {platforms.map((x) => <option key={x} value={x}>{x}</option>)}
                    </FormSelect>
                  )}
                </Field>
                <Field label="Kode voucher" help="Dari aplikasi pasien. Tandai juga sudah dipakai di aplikasi platformnya." error={err[`d:${i}:reference`]}>
                  {(c) => <FormInput {...c} lock="uppercaseCode" name={`d:${i}:reference`} {...detail(r, "reference")} required minLength={4} maxLength={60} placeholder="Contoh: TVL-88213450" />}
                </Field>
              </>
            )}
            {r.method === "paylater" && (
              <>
                <Field label="Penyedia" error={err[`d:${i}:provider`]}>
                  {(c) => (
                    <FormSelect {...c} name={`d:${i}:provider`} value={r.d.provider ?? ""} onChange={(e) => set(r.k, { d: { ...r.d, provider: e.target.value } })}>
                      <option value="">Pilih penyedia</option>
                      {PAYLATER_PROVIDERS.map((x) => <option key={x} value={x}>{x}</option>)}
                    </FormSelect>
                  )}
                </Field>
                <Field label="Nomor referensi" help="Dari aplikasi atau mesin penyedia, setelah statusnya berhasil. Cicilannya urusan pasien dengan penyedia." error={err[`d:${i}:reference`]}>
                  {(c) => <FormInput {...c} lock="uppercaseCode" name={`d:${i}:reference`} {...detail(r, "reference")} required minLength={4} maxLength={60} placeholder="Contoh: KRD-20261224-0012" />}
                </Field>
              </>
            )}
          </div>
          {rows.length > 1 && <Button type="button" variant="ghost" size="sm" className="-ml-2.5 justify-self-start text-destructive" onClick={() => setRows((x) => x.filter((y) => y.k !== r.k))}><Trash2 aria-hidden="true" /> Hapus metode ini</Button>}
        </fieldset>
      ))}
      {blocked.map((why) => (
        <p key={why} className={hint}>{`${tenders.filter((t) => reason(t) === why).map((t) => TENDER[t.method]).join(", ")}: ${why}.`}</p>
      ))}
      {online.length > 0 && <p className={hint}>{`${online.join(", ")}: gunakan Pembayaran Online di bawah.`}</p>}
      {rows.length < 6 && remaining > 0 && next && (
        <Button type="button" variant="outline" size="sm" className="justify-self-start"
          onClick={() => setRows((x) => [...x, { k: Date.now(), method: next, amount: thousands(remaining), tendered: "", d: {} }])}>
          <Plus aria-hidden="true" /> Bagi Pembayaran
        </Button>
      )}
      </FormSection>
    </form>
  );
}

// ── Lepas Kode (q-market-2): the code comes off an issued bill before any payment; the item is back at its full price ──
export function TakeOffPromoForm({ ctx, line, code, name, full, invoiceTotal }: { ctx: RenderedContext; line: string; code: string; name: string; /** the discount that goes away */ full: number; invoiceTotal: number }) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(takeOffPromoAction, {});
  if (s.ok) return <FormNotice answer={s} />;
  return (
    <form action={act} key={`q${s.n ?? 0}`} aria-label={`Lepas kode ${code} dari ${name}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="line" value={line} />
      <ConfirmSubmit label="Lepas Kode" ariaLabel={`Lepas kode ${code} dari ${name}`} variant="outline" pending={pending}
        ask={`Diskon ${rp(full)} untuk ${name} dibatalkan. Total tagihan menjadi ${rp(invoiceTotal + full)}. Kuota kodenya kembali.`} />
      <FormNotice answer={s} />
    </form>
  );
}

// ── Ajukan Void (secondary; reason) ───────────────────────────────────────────────────────────────────────────
export function VoidForm({ ctx, invoice, ownerOnly }: { ctx: RenderedContext; invoice: string; ownerOnly: boolean }) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(voidAction, {});
  const kept = useKept(s);
  const { open, toggle, form, button } = useOpener();
  const id = useId();
  if (s.ok) return <FormNotice answer={s} />;
  return (
    <FormSection title="Batalkan tagihan" description="Untuk tagihan yang salah dan belum dibayar. Tagihan tetap berlaku sampai pengajuan disetujui." stacked>
    {!open && !s.error && !pending ? <Button ref={button} type="button" variant="outline" className="justify-self-start text-destructive" onClick={() => toggle(true)}><Ban aria-hidden="true" /> Ajukan Pembatalan</Button> : (
    <form ref={form} action={act} key={`v${s.n ?? 0}`} aria-label="Ajukan pembatalan" className="grid w-full min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="invoice" value={invoice} />
      <label htmlFor={`${id}-r`} className={field}>
        <span className="text-sm font-medium text-foreground">Alasan pembatalan</span>
        <textarea id={`${id}-r`} name="reason" required minLength={3} maxLength={500} rows={3} {...kept("reason")} placeholder="Contoh: salah pilih pasien" className={`${input} py-2`} />
        <span className={hint}>{`${ownerOnly ? "Owner menyetujui." : "Manajer dapat menyetujui di hari tagihan diterbitkan. Setelah hari itu hanya Owner."} Anda tidak dapat menyetujui pengajuan sendiri.`}</span>
      </label>
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" variant="destructive" aria-disabled={pending}>Kirim Pengajuan</Button>
        <Button type="button" variant="ghost" onClick={() => toggle(false)}>Batal</Button>
      </div>
    </form>
    )}
    </FormSection>
  );
}

// ── Pembayaran Online (T-073, PR-68): a QRIS/VA/link charge for the remaining amount; Cek Status; Batalkan ─────────
// Beside the tender sheet by design: a charge is not a Terima row (T-073 plan, docs/tasks/T-073.md:94).
type PortChargeView = { id: string; channel: "qris" | "va" | "payment_link"; amount: number; state: string; order_ref: string; expires_at: string; is_simulated: boolean;
  review_flag: string | null; balance_pending: number };
const PORT_LABEL = { qris: "QRIS", va: "VA", payment_link: "Link Bayar" } as const;
export function PortPanel({ ctx, invoice, outstanding, channels, pending, simulated, tz }: {
  tz: string;
  ctx: RenderedContext; invoice: string; outstanding: number; channels: ("qris" | "va" | "payment_link")[]; pending: PortChargeView | null; simulated: boolean;
}) {
  const [s, act, busy] = useActionState<KasirFormState, FormData>(chargeAction, {});
  const [ps, pact, pbusy] = useActionState<KasirFormState, FormData>(pollAction, {});
  const [cs, cact, cbusy] = useActionState<KasirFormState, FormData>(cancelChargeAction, {});
  const [channel, setChannel] = useState(channels[0]);
  // Three actions, one answer: the last one; "Batalkan" goes before "Cek Status" when both come at once. "Dibuat" is over once the charge is gone.
  const [seen, setSeen] = useState({ s, ps, cs, last: s });
  if (seen.s !== s || seen.ps !== ps || seen.cs !== cs) setSeen({ s, ps, cs, last: seen.s !== s ? s : seen.cs !== cs ? cs : ps });
  const said = !pending && seen.last === s && s.ok ? {} : seen.last;
  return (
    <FormSection title="Pembayaran Online" description="Pasien membayar sendiri lewat QRIS, VA, atau link." stacked>
      {simulated && (
        <p className="m-0 flex items-center gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm font-semibold text-warning">
          <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
          <span>Simulasi: tidak ada uang sungguhan</span>
        </p>
      )}
      {pending ? (
        <>
          <p className="m-0 text-base font-semibold tabular-nums">{`${PORT_LABEL[pending.channel]} ${rp(pending.amount)} · menunggu pembayaran`}</p>
          <p className={hint}>{`Nomor referensi ${pending.order_ref} · berlaku sampai ${when(pending.expires_at, tz)}`}</p>
          {!simulated && <p className={hint}>{`Untuk bayar dengan cara lain, batalkan dulu tagihan ${PORT_LABEL[pending.channel]} ini.`}</p>}
          {simulated && (
            <>
              <p className={hint}>Tandai lunas, kedaluwarsa, atau gagal di halaman Simulasi Pembayaran. Untuk bayar dengan cara lain, batalkan dulu.</p>
              <Link href="/simulasi" className="inline-flex min-h-[var(--target)] items-center justify-self-start text-sm font-medium text-primary no-underline hover:underline">Buka Simulasi Pembayaran</Link>
            </>
          )}
          <div className="flex min-w-0 flex-wrap gap-2">
            <form action={pact} key={`p${ps.n ?? 0}`} aria-label="Cek status pembayaran">
              <ContextFields ctx={ctx} /><Key /><input type="hidden" name="charge" value={pending.id} />
              <Button type="submit" aria-disabled={pbusy}>Cek Status</Button>
            </form>
            <form action={cact} key={`c${cs.n ?? 0}`} aria-label="Batalkan tagihan pembayaran online">
              <ContextFields ctx={ctx} /><Key /><input type="hidden" name="charge" value={pending.id} />
              {/* A mis-tap while the patient is paying would force a new charge: ask first (HYG-AUDIT-39 W7). */}
              <ConfirmSubmit label="Batalkan" variant="outline" pending={cbusy}
                ask={`Batalkan tagihan ${PORT_LABEL[pending.channel]} ${rp(pending.amount)}? Pastikan pasien belum membayar. Untuk membayar lagi perlu dibuat tagihan baru.`} />
            </form>
          </div>
          <FormNotice answer={said} />
        </>
      ) : (
        <form action={act} key={`k${s.n ?? 0}`} aria-label="Buat tagihan pembayaran online" className="grid min-w-0 gap-3">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="invoice" value={invoice} /><input type="hidden" name="channel" value={channel} />
          <div role="group" aria-label="Cara bayar online" className={chips}>
            {channels.map((c) => (
              <button key={c} type="button" aria-pressed={channel === c} onClick={() => setChannel(c)}
                className={chip(channel === c)}>{TENDER_ICON[c]}{PORT_LABEL[c]}</button>
            ))}
          </div>
          <FormNotice answer={said} />
          <Button type="submit" variant="outline" aria-disabled={busy} className="w-full">{`Buat ${PORT_LABEL[channel]} ${rp(outstanding)}`}</Button>
        </form>
      )}
    </FormSection>
  );
}

// ── HYG-AUDIT-2 R3 cashier ─────────────────────────────────────────────────────────────────────────────────────────

// E1-05 Izinkan Mulai Sebelum Bayar: the staff accountable for collecting (FO/cashier or manager of the branch).
export function ReleaseAdditionForm({ ctx, plan, name, collectors }: { ctx: RenderedContext; plan: string; name: string; collectors: { id: string; name: string }[] }) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(releaseAdditionAction, {});
  const kept = useKept(s);
  const { open, toggle, form, button } = useOpener();
  const id = useId();
  if (s.ok) return <FormNotice answer={s} />;
  if (!open && !s.error && !pending) return <Button ref={button} type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => toggle(true)}>Izinkan Mulai Sebelum Bayar</Button>;
  return (
    <form ref={form} action={act} key={`a${s.n ?? 0}`} aria-label={`Izinkan mulai ${name}`} className="grid min-w-0 gap-3 rounded-lg border border-border p-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="plan" value={plan} />
      <label htmlFor={`${id}-c`} className={field}>
        <span className={FIELD_LABEL}>Siapa yang akan menagih</span>
        <FormCombobox id={`${id}-c`} name="collector" {...kept("collector", "", collectors)} searchPlaceholder="Cari staf…" aria-describedby={`${id}-h`}>
          <option value="">Pilih kasir atau manajer…</option>
          {collectors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </FormCombobox>
      </label>
      {collectors.length === 0 && <p className={hint}>Belum ada kasir atau manajer di cabang ini yang bisa dipilih.</p>}
      <p id={`${id}-h`} className={hint}>Tindakan boleh dimulai sebelum dibayar. Staf ini yang menagihnya nanti. Izinnya dicatat atas nama Anda.</p>
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" variant="outline" aria-disabled={pending || collectors.length === 0}>Izinkan Mulai</Button>
        <Button type="button" variant="ghost" onClick={() => toggle(false)}>Batal</Button>
      </div>
    </form>
  );
}

// E1-08 Biaya Konsultasi: Tagih Konsultasi (then the ordinary Terima on the returned tagihan) or Bebaskan with a valid free control or an
// unused kontrol_gratis complaint (PR-43, B-02; waiver=complaint with the complaint id — HYG-AUDIT-39 W7).
export function ConsultationForms({ ctx, visit, controls, complaints = [], tz }: {
  tz: string;
  ctx: RenderedContext; visit: string; controls: { id: string; item: string; control_date: string }[]; complaints?: { id: string; resolved_at: string }[];
}) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(chargeConsultationAction, {});
  const announce = useAnnounce(); // the row leaves the list with a waiver, so the answer is said above the lists
  const [es, eact, epending] = useActionState<KasirFormState, FormData>(async (prev, f) => {
    const r = await exemptConsultationAction(prev, f);
    if (r.ok) announce(r.ok);
    return r;
  }, {});
  const options = [
    ...controls.map((c) => ({ value: `control:${c.id}`, label: `Kontrol gratis · ${c.item} · ${c.control_date}` })),
    ...complaints.map((c) => ({ value: `complaint:${c.id}`, label: `Keluhan kontrol gratis · selesai ${day(c.resolved_at, tz)}` })),
  ];
  const [picked, setBasis] = useState("");
  const basis = options.some((o) => o.value === picked) ? picked : options[0]?.value ?? ""; // a reason that left the list is not sent
  const [waiver, ref] = basis.split(":");
  const id = useId();
  if (es.ok) return <FormNotice answer={es} />;
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        {options.length === 0 && <p className={`${hint} flex-[1_1_16rem] self-center`}>Tidak ada kontrol gratis atau keluhan kontrol gratis yang berlaku untuk pasien ini.</p>}
        <form action={act} key={`q${s.n ?? 0}`} aria-label="Tagih biaya konsultasi">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
          <Button type="submit" variant="outline" aria-disabled={pending}>Tagih Konsultasi</Button>
        </form>
        {options.length > 0 && (
          <form action={eact} key={`e${es.n ?? 0}`} aria-label="Bebaskan biaya konsultasi" className="flex min-w-0 flex-wrap items-end gap-2">
            <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
            <input type="hidden" name="waiver" value={waiver ?? ""} /><input type="hidden" name="ref" value={ref ?? ""} />
            <label htmlFor={`${id}-k`} className={field}>
              <span className="text-xs text-muted-foreground">Alasan dibebaskan</span>
              <FormCombobox id={`${id}-k`} value={basis} onChange={(e) => setBasis(e.target.value)} searchPlaceholder="Cari kontrol atau keluhan…">
                {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </FormCombobox>
            </label>
            <Button type="submit" variant="ghost" aria-disabled={epending}>Bebaskan</Button>
          </form>
        )}
      </div>
      <FormNotice answer={s} /><FormNotice answer={es} />
    </div>
  );
}

type DepositMethod = "cash" | "edc" | "transfer" | "qris_manual" | "balance";
// E1-10 Terima DP: the service's DP amount (fixed by the catalogue), Tunai/EDC/Transfer/QRIS with its reference (0277); a KW receipt.
export function DepositReceiveForm({ ctx, appointment, amount, balance = 0 }: { ctx: RenderedContext; appointment: string; amount: number; balance?: number }) {
  const announce = useAnnounce(); // N01: the row leaves "Janji menunggu DP" with the answer, so the answer is said above the lists
  const [s, act] = useActionState<KasirFormState, FormData>(async (prev, f) => {
    const r = await receiveDepositAction(prev, f);
    if (r.receipt && r.ok) announce(r.ok);
    return r;
  }, {});
  const kept = useKept(s);
  const [method, setMethod] = useState<DepositMethod>("cash");
  const [card, setCard] = useState<Record<string, string>>({});
  const id = useId();
  if (s.receipt) {
    return (
      <div className="grid min-w-0 gap-2">
        <FormNotice answer={s} />
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <PrintSlip receipt={s.receipt} main size="sm" />
          <Link href={`/kasir/struk/${s.receipt}`} className={`${buttonVariants({ variant: "ghost", size: "sm" })} no-underline`}>Lihat Struk</Link>
        </div>
      </div>
    );
  }
  return (
    <form action={act} key={`d${s.n ?? 0}`} aria-label="Terima DP booking" onKeyDown={enterMoves} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="appointment" value={appointment} /><input type="hidden" name="amount" value={amount} />
      <div className="grid min-w-0 max-w-sm gap-1">
        <span id={`${id}-m`} className={FIELD_LABEL}>Metode</span>
        <FormSegmented name="method" value={method} onValueChange={(v) => setMethod(v as DepositMethod)} aria-labelledby={`${id}-m`} className="[&>button]:basis-16"
          options={[{ value: "cash", label: "Tunai" }, { value: "edc", label: "EDC" }, { value: "transfer", label: "Transfer" }, { value: "qris_manual", label: "QRIS" }, ...(balance >= amount ? [{ value: "balance", label: "Saldo" }] : [])]} />
      </div>
      {method === "cash" && (
        <label htmlFor={`${id}-t`} className={`${field} max-w-xs`}><span className={FIELD_LABEL}>Uang diterima dari pasien</span>
          <FormInput id={`${id}-t`} lock="rupiah" name="tendered" {...kept("tendered")} placeholder={thousands(amount)} className="tabular-nums" />
        </label>
      )}
      {method === "balance" && <p className={hint}>{`Dipotong dari saldo pasien. Sisa saldo ${rp(balance - amount)}.`}</p>}
      {(method === "edc" || method === "transfer") && (
        <div className={grid2}>
          {method === "edc" && <CardFields value={card} onChange={setCard} />}
          <label className={field}><span className={FIELD_LABEL}>Bank</span><FormInput lock="letters" name="bank" {...kept("bank")} placeholder="Contoh: BCA" /></label>
          <label className={field}><span className={FIELD_LABEL}>Referensi</span><FormInput name="reference" {...kept("reference")} maxLength={60} placeholder="Nomor referensi atau trace" /></label>
        </div>
      )}
      {method === "qris_manual" && <div className="grid min-w-0 max-w-xs"><MachineField kind="qris" value={kept("machine").value} onChange={(v) => kept("machine").onChange({ target: { value: v } } as React.ChangeEvent<HTMLSelectElement>)} /></div>}
      {method === "qris_manual" && (
        <label htmlFor={`${id}-q`} className={`${field} max-w-xs`}><span className={FIELD_LABEL}>Nomor referensi QRIS</span>
          <FormInput id={`${id}-q`} name="reference" {...kept("reference")} required minLength={6} maxLength={60} placeholder="Dari bukti bayar pasien" />
          <span className={hint}>Cek dulu di aplikasi bank atau mutasi rekening bahwa uangnya sudah masuk.</span>
        </label>
      )}
      <FormNotice answer={s} />
      <SubmitButton variant="outline" pendingLabel="Memproses…" className="justify-self-start">{`Terima DP ${rp(amount)}`}</SubmitButton>
    </form>
  );
}

// E1-10 Refund DP (klinik): a clinic cause; cancels the appointment when it is still scheduled.
export function DepositRefundForm({ ctx, deposit, amount, paidBy, held }: { held: boolean; ctx: RenderedContext; deposit: string; amount: number; paidBy: string }) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(refundDepositAction, {});
  const kept = useKept(s);
  const { open, toggle, form, button } = useOpener();
  const ways = dpBack(paidBy, held);
  const [method, setMethod] = useState<"cash" | "edc" | "transfer">(ways[0]?.value ?? "transfer");
  const id = useId();
  if (!ways.length) return <p className={hint}>DP ini dibayar dari saldo. Batalkan janjinya oleh klinik di Jadwal, lalu DP kembali ke saldo.</p>;
  if (s.ok) return <FormNotice answer={s} />;
  if (!open && !s.error && !pending) return <Button ref={button} type="button" variant="ghost" size="sm" className="-ml-3 justify-self-start" onClick={() => toggle(true)}>Refund DP (klinik)</Button>;
  return (
    <form ref={form} action={act} key={`r${s.n ?? 0}`} aria-label="Refund DP karena klinik" className="grid w-full min-w-0 gap-2 border-t border-border pt-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="deposit" value={deposit} />
      <p className={hint}>{`${rp(amount)} dikembalikan karena sebab dari klinik. Janji yang masih terjadwal ikut dibatalkan.`}</p>
      <div className="grid min-w-0 max-w-sm gap-1">
        <span id={`${id}-m`} className={FIELD_LABEL}>Cara pengembalian</span>
        <FormSegmented name="method" value={method} onValueChange={(v) => setMethod(v as "cash" | "edc" | "transfer")} aria-labelledby={`${id}-m`} className="[&>button]:basis-16"
          options={ways} />
        {paidBy === "cash" && !held && <span className={hint}>{DP_NOT_IN_DRAWER}</span>}
      </div>
      {method !== "cash" && (
        <div className={grid2}>
          <label className={field}><span className={FIELD_LABEL}>Bank</span><FormInput lock="letters" name="bank" {...kept("bank")} placeholder="Contoh: BCA" /></label>
          <label className={field}><span className={FIELD_LABEL}>Referensi</span><FormInput name="reference" {...kept("reference")} maxLength={60} placeholder="Nomor referensi" /></label>
        </div>
      )}
      <label htmlFor={`${id}-r`} className={field}><span className={FIELD_LABEL}>Alasan</span>
        <textarea id={`${id}-r`} name="reason" rows={2} minLength={3} maxLength={500} required {...kept("reason")} placeholder="Contoh: dokter berhalangan" className={`${input} py-2`} />
      </label>
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" variant="destructive" aria-disabled={pending}>Refund DP</Button>
        <Button type="button" variant="ghost" onClick={() => toggle(false)}>Batal</Button>
      </div>
    </form>
  );
}

// E1-17 Atribusi BC: closing/guiding BC of the branch; replacing a set BC asks for a reason and waits in Persetujuan.
// paid (0255): money was received, so filling in a forgotten BC also asks why; the server decides whether it needs approval.
// fillOnly (N01): the owner may set a missing BC but not ask to replace one (attribution_correction, 0022), so a set one is not offered.
export function AttributionForm({ ctx, invoice, bcs, closing, guiding, paid = false, fillOnly = false }: {
  ctx: RenderedContext; invoice: string; bcs: { id: string; name: string }[]; closing: string | null; guiding: string | null; paid?: boolean; fillOnly?: boolean;
}) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(attributeAction, {});
  const kept = useKept(s);
  const [c, setC] = useState(closing ?? "");
  const [g, setG] = useState(guiding ?? "");
  const id = useId();
  const replacing = (!!closing && c !== "" && c !== closing) || (!!guiding && g !== "" && g !== guiding);
  const filling = (paid || !!s.error) && ((!closing && c !== "") || (!guiding && g !== ""));
  return (
    <form action={act} key={`b${s.n ?? 0}`} aria-label="BC penjualan ini" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="invoice" value={invoice} />
      <div className={grid2}>
        {!(fillOnly && closing) && <label htmlFor={`${id}-c`} className={field}><span className={FIELD_LABEL}>BC Closing</span>
          <FormCombobox id={`${id}-c`} name="closing_bc" value={c} onChange={(e) => setC(e.target.value)} searchPlaceholder="Cari BC…">
            <option value="">{closing ? "Tidak diubah" : "Belum ditentukan"}</option>
            {bcs.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </FormCombobox>
        </label>}
        {!(fillOnly && guiding) && <label htmlFor={`${id}-g`} className={field}><span className={FIELD_LABEL}>BC Pembimbing</span>
          <FormCombobox id={`${id}-g`} name="guiding_bc" value={g} onChange={(e) => setG(e.target.value)} searchPlaceholder="Cari BC…">
            <option value="">{guiding ? "Tidak diubah" : "Belum ditentukan"}</option>
            {bcs.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </FormCombobox>
        </label>}
      </div>
      {(replacing || filling) && (
        <label htmlFor={`${id}-r`} className={field}><span className={FIELD_LABEL}>{replacing ? "Alasan koreksi" : "Alasan"}</span>
          <textarea id={`${id}-r`} name="reason" rows={2} minLength={3} maxLength={500} required {...kept("reason")} placeholder={replacing ? "Tulis alasan mengganti BC" : "Contoh: BC lupa dipilih saat bayar"} className={`${input} py-2`} />
          <span className={hint}>{replacing ? "Mengganti BC yang sudah tercatat menunggu persetujuan di Persetujuan." : "Langsung tercatat bila Anda mengisi nama orang lain di hari penjualan. Perlu persetujuan bila Anda mengisi nama sendiri, mengisi di hari lain, atau komisinya sudah diajukan."}</span>
        </label>
      )}
      <FormNotice answer={s} />
      <Button type="submit" variant="outline" aria-disabled={pending || bcs.length === 0} className="justify-self-start">Simpan BC</Button>
    </form>
  );
}

// E1-04 Kirim Tagihan WhatsApp: queues the visit's unpaid bill (no treatment names; consent applied at dispatch).
export function BillForm({ ctx, visit }: { ctx: RenderedContext; visit: string }) {
  const [s, act, pending] = useActionState<KasirFormState, FormData>(billAction, {});
  return (
    <form action={act} key={`w${s.n ?? 0}`} aria-label="Kirim tagihan WhatsApp" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
      <Button type="submit" variant="outline" aria-disabled={pending} className="justify-self-start"><Send aria-hidden="true" /> Kirim Tagihan WhatsApp</Button>
      <FormNotice answer={s} />
    </form>
  );
}

// E1-01 Jual Paket: one package (quantity 1) for the patient, no visit; optional closing BC at sale (E1-17). Then Terima the DP.
export function PackageSaleForm({ ctx, patient, branch, packages, bcs, preset, offers = [] }: {
  ctx: RenderedContext; patient: string; branch: string | null; packages: { item_id: string; name: string; price: number | null; goods?: { name: string; quantity: number }[] }[];
  bcs: { id: string; name: string }[]; preset?: { item?: string; bc?: string }; offers?: PromoOffer[];
}) {
  const [s, act] = useActionState<KasirFormState, FormData>(issueAction, {});
  // preset (N01): the package and BC the row "Paket dipilih" names; only what this branch offers is taken over.
  const [pick, setPick] = useState(packages.some((x) => x.item_id === preset?.item && x.price != null) ? preset!.item! : "");
  const [bc, setBc] = useState(bcs.some((b) => b.id === preset?.bc) ? preset!.bc! : ""); // kept through a refusal
  const id = useId();
  const [promo, setPromo] = useState("");
  const chosen = packages.find((x) => x.item_id === pick);
  return (
    <form action={act} key={`p${s.n ?? 0}`} aria-label="Jual paket" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="sale" value="package" /><input type="hidden" name="patient" value={patient} />
      {branch && <input type="hidden" name="branch" value={branch} />}
      {pick && <><input type="hidden" name="item:0" value={pick} /><input type="hidden" name="qty:0" value="1" />{promo && <input type="hidden" name="promo:0" value={promo} />}</>}
      <div className={grid2}>
        <label htmlFor={`${id}-p`} className={field}><span className={FIELD_LABEL}>Paket</span>
          <FormCombobox id={`${id}-p`} value={pick} onChange={(e) => { setPick(e.target.value); setPromo(""); }} searchPlaceholder="Cari paket…">
            <option value="">Pilih paket…</option>
            {packages.map((x) => <option key={x.item_id} value={x.item_id} disabled={x.price == null}>{`${x.name} · ${x.price == null ? "harga belum ada" : rp(x.price)}`}</option>)}
          </FormCombobox>
        </label>
        <label htmlFor={`${id}-b`} className={field}><span className={FIELD_LABEL}>BC Closing (opsional)</span>
          <FormCombobox id={`${id}-b`} name="closing_bc" value={bc} onChange={(e) => setBc(e.target.value)} searchPlaceholder="Cari BC…">
            <option value="">Belum ditentukan</option>
            {bcs.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </FormCombobox>
        </label>
      </div>
      {chosen?.price != null && (
        <p className={`${hint} tabular-nums`}>{`Harga ${rp(chosen.price)}. Setelah tagihan terbit, pasien membayar penuh atau minimal DP paket. Sesi terbuka sesuai nilai yang dibayar.`}</p>
      )}
      {chosen?.goods && <p className={hint}>{`Termasuk produk: ${chosen.goods.map((g) => `${g.quantity} ${g.name}`).join(", ")}. Diserahkan setelah bagiannya lunas. Harga paket ini tidak memakai kode promo.`}</p>}
      {chosen?.price != null && !chosen.goods && <PromoOffers name={chosen.name} offers={offersFor(offers, pick)} bill={{ total: chosen.price, treatments: null, item: pick, price: chosen.price, quantity: 1, others: [] }} chosen={promo} onPick={setPromo} />}
      <FormNotice answer={s}>{s.bill && <Link href={`/kasir/${s.bill}`} className="font-semibold underline underline-offset-2">Buka tagihannya</Link>}</FormNotice>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <SubmitButton pendingLabel="Memproses…" aria-disabled={!pick} aria-describedby={pick ? undefined : `${id}-why`}>Terbitkan Tagihan Paket</SubmitButton>
        {!pick && <p id={`${id}-why`} className={hint}>Pilih paket dulu.</p>}
      </div>
    </form>
  );
}
