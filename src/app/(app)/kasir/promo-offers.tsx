"use client";
// The codes that run for one line of the bill, to tap instead of type (q-market-2). What the cashier cannot give now says why.
import type { PromoOffer } from "../../../modules/promo/offers";
import { promoConditions, promoValue } from "../../../modules/promo/terms";
import { rp } from "./labels";

const REFUSED: Record<string, string> = {
  promo_patient_limit: "pasien ini sudah memakainya", promo_birthday: "bukan bulan ulang tahun pasien", promo_birthday_unknown: "tanggal lahir pasien belum ada",
};
// `bill`: the total before discount as the form knows it (medicines included; the server leaves them out and has the last word).
function why(o: PromoOffer, bill: number): string {
  if (o.refusal) return REFUSED[o.refusal] ?? "tidak bisa dipakai pasien ini";
  if (o.min_spend && bill < o.min_spend) return `kurang ${rp(o.min_spend - bill)} dari tagihan minimum`;
  return "";
}
export const offersFor = (offers: PromoOffer[], item: string) => offers.filter((o) => o.item_ids.includes(item));

export function PromoOffers({ name, offers, bill, chosen, onPick }: { name: string; offers: PromoOffer[]; bill: number; chosen: string; onPick: (code: string) => void }) {
  if (offers.length === 0) return null;
  return (
    <div role="group" aria-label={`Promo untuk ${name}`} className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-2">
      {offers.map((o) => {
        const on = chosen === o.code;
        const no = why(o, bill);
        const facts = [...promoConditions(o), no].filter(Boolean).join(" · ");
        return (
          <button key={o.code} type="button" aria-pressed={on} disabled={!!no && !on} onClick={() => onPick(on ? "" : o.code)}
            className={`press grid min-h-[var(--target)] min-w-0 cursor-pointer content-center gap-0.5 rounded-md border px-3 py-1.5 text-left text-sm disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground ${
              on ? "border-transparent bg-tint-select text-tint-ink forced-colors:border-[Highlight]" : "border-border bg-background text-foreground hover:bg-accent active:bg-pressed"}`}>
            <span className="font-medium [overflow-wrap:anywhere]">{`${o.voucher ? "Voucher pasien" : o.code} · ${promoValue(o)}`}</span>
            {facts && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{facts.replace(/^./, (c) => c.toUpperCase())}</span>}
          </button>
        );
      })}
    </div>
  );
}
