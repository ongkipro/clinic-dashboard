"use client";
// The codes that run for one line of the bill, to tap instead of type (q-market-2). What the cashier cannot give now says why.
import type { PromoOffer } from "../../../modules/promo/offers";
import { promoConditions, promoValue } from "../../../modules/promo/terms";
import { rp } from "./labels";

const REFUSED: Record<string, string> = {
  promo_patient_limit: "pasien ini sudah memakainya", promo_birthday: "bukan bulan ulang tahun pasien", promo_birthday_unknown: "tanggal lahir pasien belum ada",
};
// What the form knows of the bill. total: before discount (medicines included; the server leaves them out and has the last word); treatments: null when not known.
export type BillNow = { total: number; treatments: number | null; item: string; price: number | null; quantity: number; others: string[] };
function why(o: PromoOffer, b: BillNow): string {
  if (!o.runs_now) return "sekarang di luar waktunya";
  if (o.refusal) return REFUSED[o.refusal] ?? "tidak bisa dipakai pasien ini";
  if (o.first_time && o.had?.includes(b.item)) return "pasien sudah pernah";
  if (o.first_time && !o.had) return "pilih pasiennya dulu";
  if (o.first_time && b.quantity > 1) return "hanya untuk jumlah 1";
  if (o.with_item_ids.length > 0 && !b.others.some((x) => o.with_item_ids.includes(x))) return "item itu belum ada di tagihan";
  if (o.min_items && b.treatments !== null && b.treatments < o.min_items) return `baru ${b.treatments} tindakan`;
  if (o.discount_kind === "price" && b.price !== null && Number(o.discount_value) >= b.price) return "harga sekarang sudah lebih murah";
  if (o.min_spend && b.total < o.min_spend) return `kurang ${rp(o.min_spend - b.total)} dari tagihan minimum`;
  return "";
}
/** MF-5: what a member gets on this treatment, taken by itself; the cashier may tap another code instead. */
export const memberCode = (offers: PromoOffer[], item: string) => offers.find((o) => o.member && o.runs_now && !o.refusal && o.item_ids.includes(item))?.code ?? "";
export const offersFor = (offers: PromoOffer[], item: string) => offers.filter((o) => o.item_ids.includes(item));

export function PromoOffers({ name, offers, bill, chosen, onPick }: { name: string; offers: PromoOffer[]; bill: BillNow; chosen: string; onPick: (code: string) => void }) {
  if (offers.length === 0) return null;
  return (
    <div role="group" aria-label={`Promo untuk ${name}`} className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-2">
      {/* what the patient can use now comes first */}
      {offers.map((o) => ({ o, no: why(o, bill) })).sort((a, b) => Number(!!a.no) - Number(!!b.no)).map(({ o, no }) => {
        const on = chosen === o.code;
        const facts = [...promoConditions(o), no].filter(Boolean).join(" · ");
        return (
          <button key={o.code} type="button" aria-pressed={on} disabled={!!no && !on} onClick={() => onPick(on ? "" : o.code)}
            className={`press grid min-h-[var(--target)] min-w-0 cursor-pointer content-center gap-0.5 rounded-md border px-3 py-1.5 text-left text-sm disabled:cursor-not-allowed disabled:border-dashed disabled:bg-transparent disabled:text-muted-foreground ${
              on ? "border-transparent bg-tint-select text-tint-ink forced-colors:border-[Highlight]" : "border-border bg-background text-foreground hover:bg-accent active:bg-pressed"}`}>
            <span className="font-medium [overflow-wrap:anywhere]">{`${o.member ? `Member ${o.member}` : o.platform ? `Voucher ${o.platform}: ${o.offer ?? o.code}` : o.voucher ? "Voucher pasien" : o.code} · ${promoValue(o)}`}</span>
            {facts && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{facts.replace(/^./, (c) => c.toUpperCase())}</span>}
          </button>
        );
      })}
    </div>
  );
}
