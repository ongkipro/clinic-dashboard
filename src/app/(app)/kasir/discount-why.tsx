"use client";
// Why a line is discounted by hand (P06, rulebook 23 and 39): one reason from the list, a short note where the list is not enough, and for a touch-up the paid
// treatment it repeats. The values live in the row of IssueForm, so a refusal keeps them.
import type { TouchUpOption } from "../../../modules/cashier/discounts/free-work";
import { type DiscountReason, FULL_REASONS, isReason, REASON_LABEL } from "../../../modules/cashier/discounts/reasons";
import { Checkbox } from "../../../components/ui/checkbox";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FormSelect } from "../../../components/ui/form-select";
import { rp, when } from "./labels";

export type Why = { reason: string; note: string; original: string; fee: boolean; /** konten: the promo code of that person */ person: string };
export const NO_WHY: Why = { reason: "", note: "", original: "", fee: false, person: "" };

export function DiscountWhyFields({ i, name, why, full, visit, originals, onChange, tz, wrong = {} }: {
  /** the refusal of the last press, by input name; a sentence goes once its field is filled in */ wrong?: Record<string, string>;
  tz: string;
  i: number; name: string; why: Why; /** the discount takes the whole price */ full: boolean; visit: boolean; originals: TouchUpOption[]; onChange: (p: Partial<Why>) => void;
}) {
  const reasons = (Object.keys(REASON_LABEL) as DiscountReason[]).filter((r) => (visit || r !== "touch_up") && (!full || FULL_REASONS.includes(r)));
  const reason = isReason(why.reason) && reasons.includes(why.reason) ? why.reason : "";
  const gift = reason === "hadiah" || reason === "staf" || reason === "konten";
  return (
    <div className="grid min-w-0 gap-3 min-[700px]:grid-cols-2">
      <Field label="Alasan diskon" error={reason ? undefined : wrong[`why:${i}`]} help={full ? "Harga penuh digratiskan, jadi selalu menunggu persetujuan." : undefined}>
        {(c) => (
          <FormSelect {...c} name={`why:${i}`} aria-label={`Alasan diskon ${name}`} value={reason} placeholder="Pilih alasan" onChange={(e) => onChange({ reason: e.target.value })}>
            <option value="">Pilih alasan</option>
            {reasons.map((r) => <option key={r} value={r}>{REASON_LABEL[r]}</option>)}
          </FormSelect>
        )}
      </Field>
      <Field label="Catatan" error={why.note.trim().length < 3 ? wrong[`note:${i}`] : undefined} optional={reason !== "lain"} help="Jangan tulis kondisi kesehatan pasien di sini.">
        {(c) => <FormInput {...c} name={`note:${i}`} maxLength={200} aria-label={`Catatan diskon ${name}`} value={why.note} placeholder="Contoh: dijanjikan manajer" onChange={(e) => onChange({ note: e.target.value })} />}
      </Field>
      {reason === "touch_up" && (originals.length > 0 ? (
        <Field label="Mengulang tindakan yang mana" error={why.original ? undefined : wrong[`orig:${i}`]} className="min-[700px]:col-span-2" help="Potongannya paling banyak sebesar yang dibayar untuk tindakan itu. Pengulangan kedua dan seterusnya diputuskan Owner.">
          {(c) => (
            <FormSelect {...c} name={`orig:${i}`} aria-label={`Tindakan yang diulang untuk ${name}`} value={why.original} placeholder="Pilih tindakan" onChange={(e) => onChange({ original: e.target.value })}>
              <option value="">Pilih tindakan</option>
              {originals.map((o) => (
                <option key={o.line_id} value={o.line_id}>{`${o.name} · ${when(o.issued_at, tz)} · ${rp(o.amount)}${o.given ? ` · sudah diulang ${o.given} kali` : ""}`}</option>
              ))}
            </FormSelect>
          )}
        </Field>
      ) : <p className="m-0 text-sm text-muted-foreground min-[700px]:col-span-2">Pasien ini belum punya tindakan yang sudah dibayar lunas, jadi belum ada yang bisa diulang.</p>)}
      {reason === "konten" && (
        <Field label="Kode promo orang itu" optional className="min-[700px]:col-span-2" help="Kode yang disebutkan ke pengikutnya. Laporan Tindakan & Produk Gratis lalu menunjukkan berapa pasien yang datang memakainya.">
          {(c) => <FormInput {...c} name={`person:${i}`} lock="uppercaseCode" maxLength={32} aria-label={`Kode promo orang itu untuk ${name}`} value={why.person} placeholder="Contoh: SARAH10" className="min-[700px]:max-w-80" onChange={(e) => onChange({ person: e.target.value })} />}
        </Field>
      )}
      {gift && full && visit && (
        <label className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 text-sm max-md:min-h-[44px] min-[700px]:col-span-2">
          <Checkbox checked={why.fee} onCheckedChange={(v) => onChange({ fee: v === true })} />
          <span className="min-w-0">Biaya konsultasi kunjungan ini ikut digratiskan</span>
          {why.fee && <input type="hidden" name={`fee:${i}`} value="1" />}
        </label>
      )}
    </div>
  );
}
