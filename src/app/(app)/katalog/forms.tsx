"use client";
// Katalog forms (UX-25): the version form (Simpan; "Minta Review" when a clinical field differs
// from the active version, PR-41) and Tarik Ajuan for a pending clinical change. The database
// decides; the button text only tells the editor what will happen.
// Each kind shows its own fields. catalog_publish sets every field it is not given to empty (it carries only the service
// parts over), so a field the kind does not show is posted as stored (tests/catalog/katalog-hidden-fields.test.ts).
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormColumns, FormSection } from "../../../components/templates/form-page";
import { Field } from "../../../components/ui/field";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_HINT, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { type KatalogState, publishAction, withdrawAction } from "./actions";
import { FormEnd, OptionalGroup, RupiahField, ScopeTicks, TextField, Tick } from "./form-parts";
import { CONSENT_HINT, CONSENT_LABEL, CONSENT_STANDARD, KIND_LABEL } from "./labels";
import { DP_HELP } from "./limits";
import { STORAGE_LABEL } from "../stok/labels";
import { TaxFields } from "./tax-fields";

export type Initial = {
  name: string; tax_category: string; tax_basis: string; normal_price: string; control_count: string; control_validity_days: string;
  booking_dp_enabled: boolean; booking_dp_amount: string; min_dp_pct: string; installments_allowed: boolean; validity_days: string;
  commission_scope: string[]; indications: string; contraindications: string; consent_template: string; delegation: string;
};
const CLINICAL = ["indications", "contraindications", "consent_template", "delegation"] as const;
const CLINICAL_FIELDS = [["indications", "Indikasi"], ["contraindications", "Kontraindikasi"], ["consent_template", CONSENT_LABEL], ["delegation", "Delegasi"]] as const;
const TWO = "grid min-w-0 items-start gap-4 min-[700px]:grid-cols-2";
const has = (s: string) => !["", "0"].includes(s.trim());

/** Fields this kind does not show, posted as stored. */
function Stored({ initial, names }: { initial: Initial; names: (keyof Initial)[] }) {
  return names.map((k) => {
    const v = initial[k];
    if (typeof v === "boolean") return v ? <input key={k} type="hidden" name={k} value="1" /> : null;
    return <input key={k} type="hidden" name={k} value={String(v)} />;
  });
}

/** AU-goods-6: the stock data of a new product or material in the same form, for who may write it. The group stays the pharmacist's, so what is incomplete stays out of sale as before. */
function StockFields({ may, values, bad }: { may: boolean; values?: Record<string, string>; bad: (k: string) => string | undefined }) {
  const [on, setOn] = useState(values ? values.stock === "1" : true);
  if (!may) return <FormSection title="Stok" stacked><p className={FIELD_HINT}>Setelah disimpan, Admin Pusat, Pembelian, atau Apoteker mencatat satuan dan penyimpanannya di Master Item. Sejak itu barang ini bisa dipesan dan diterima.</p></FormSection>;
  return (
    <FormSection title="Stok" description="Supaya barang ini langsung bisa dipesan dan diterima." stacked>
      <Tick name="stock" value="1" defaultChecked={on} onChange={(e) => setOn(e.target.checked)}>Catat stoknya di Master Item</Tick>
      {on && (
        <>
          <div className={TWO}>
            <TextField name="stock_unit" label="Satuan pakai" value={values?.stock_unit ?? ""} placeholder="Contoh: ml, U, pcs" help="Satuan saat barang dipakai. Tidak dapat diubah setelah ada stok." error={bad("stock_unit")} />
            <Field label="Suhu simpan">{(c) => (
              <FormSelect {...c} name="stock_storage" defaultValue={values?.stock_storage ?? "ruang"}>{Object.entries(STORAGE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</FormSelect>
            )}</Field>
          </div>
          <TextField name="stock_number" label="Nomor izin edar (BPOM/KFA), boleh kosong" lock="uppercaseCode" value={values?.stock_number ?? ""} placeholder="Contoh: NA18230100001" error={bad("stock_number")} />
          <p className={FIELD_HINT}>Golongan produk diisi Apoteker. Batas minimum tiap cabang diatur Pembelian atau Apoteker.</p>
        </>
      )}
    </FormSection>
  );
}

export function VersionForm({ ctx, itemId, kind: givenKind, initial, clinicalActive, canSeeClinical, cancelHref, defaults, pkp = false, seen, stock = false }: {
  stock?: boolean; // who saves may also write the stock data (stock_item_save): Admin Pusat
  seen?: number; ctx: RenderedContext; itemId: string | null; kind: string; initial: Initial; clinicalActive: Record<(typeof CLINICAL)[number], string>; canSeeClinical: boolean; cancelHref: string;
  pkp?: boolean;
  defaults?: { days: number; dpPct: number | null; instalments: boolean }; // SET-8, SET-9: what an empty field of a package means
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState<KatalogState, FormData>(publishAction, {});
  const v = (k: keyof Initial) => (state.values?.[k] ?? String(initial[k] ?? ""));
  const on = (k: "booking_dp_enabled" | "installments_allowed") => (state.values ? state.values[k] === "1" : initial[k]);
  const bad = (k: string) => state.fields?.[k];
  const [kind, setKind] = useState(state.values?.kind ?? givenKind);
  const [clinical, setClinical] = useState<Record<string, string>>(() => Object.fromEntries(CLINICAL.map((k) => [k, state.values?.[k] ?? initial[k]])));
  const [dp, setDp] = useState(on("booking_dp_enabled"));
  const service = kind === "service", pack = kind === "package";
  // A refusal about a stored control or DP value this kind does not show (a price now below its DP) brings those fields into view, and
  // they stay: a field that blocks the save must be reachable.
  const [asked, setAsked] = useState(false);
  if (itemId && !asked && (bad("control_count") || bad("control_validity_days") || bad("booking_dp_amount"))) setAsked(true);
  const goods = !itemId && !service && !pack;
  const showExtras = service || pack || asked;
  // A product or material normally has no control, booking deposit or clinical text; clinical text it does hold stays in view.
  const showClinical = canSeeClinical && (service || pack || CLINICAL.some((k) => initial[k].trim() !== ""));
  const changed = CLINICAL.some((k) => (showClinical ? clinical[k] : initial[k]).trim() !== clinicalActive[k].trim());
  const extras = (
    <>
      <TextField name="control_count" label="Kontrol gratis (kali)" value={v("control_count")} placeholder="0" lock="digits" error={bad("control_count")} />
      <TextField name="control_validity_days" label="Masa berlaku kontrol (hari)" value={v("control_validity_days")} placeholder="Contoh: 14" lock="digits" error={bad("control_validity_days")} />
      {/* The amount follows its checkbox (audit V2 P2): shown, indented, only while DP booking is on (ignored when off). */}
      <div className="grid min-w-0 gap-2">
        <Tick name="booking_dp_enabled" value="1" defaultChecked={dp} onChange={(e) => setDp(e.target.checked)}>DP booking</Tick>
        <div hidden={!dp} className="pl-7"><RupiahField name="booking_dp_amount" label="Nominal DP booking (Rp)" value={v("booking_dp_amount")} placeholder="Contoh: 100.000" help={DP_HELP} error={bad("booking_dp_amount")} /></div>
      </div>
    </>
  );
  const clinicalFields = CLINICAL_FIELDS.map(([k, l]) => (
    <Field key={k} label={l} help={k === "consent_template" ? CONSENT_HINT : undefined} error={bad(k)}>
      {(c) => <textarea {...c} className={FIELD_TEXTAREA} name={k} value={clinical[k]} placeholder={k === "consent_template" ? CONSENT_STANDARD : `Tulis ${l.toLowerCase()}`} onChange={(e) => setClinical((cur) => ({ ...cur, [k]: e.target.value }))} />}
    </Field>
  ));
  const CLINICAL_NOTE = itemId ? "Perubahan di bagian ini berlaku setelah direview Penanggung Jawab Klinik. Sampai disetujui, data yang sekarang tetap dipakai."
    : "Boleh dikosongkan. Bila diisi, item baru bisa dijual setelah direview Penanggung Jawab Klinik.";
  // Closed for a new item and for a package, where it is seldom filled; an edit shows what the item holds.
  const clinicalClosed = !itemId || pack;
  return (
    // The answer keeps what was typed and ticked: React's reset after an action would put ticks back to the stored ones.
    <form action={action} onReset={(e) => e.preventDefault()} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4" aria-label={itemId ? "Ubah item katalog" : "Item katalog baru"}>
      <ContextFields ctx={ctx} />
      <FormColumns side={(
        <>
          <FormSection title="Pajak" description="Menentukan apakah item ini kena PPN." stacked>
            <TaxFields key={kind} kind={kind} tax={v("tax_category")} basis={v("tax_basis")} by={state.values?.tax_by} pkp={pkp} isNew={!itemId} bad={bad} />
          </FormSection>
          {showExtras && !pack && <FormSection title="Kontrol & DP booking" stacked>{extras}</FormSection>}
          {pack && (
            <OptionalGroup id="kontrol-dp" title="Kontrol & DP booking" filled={has(initial.control_count) || has(initial.control_validity_days) || initial.booking_dp_enabled}
              open={!!(bad("control_count") || bad("control_validity_days") || bad("booking_dp_amount"))}>{extras}</OptionalGroup>
          )}
          {itemId && (
            <FormSection title="Catatan perubahan" stacked>
              <TextField name="reason" label="Alasan perubahan" value={state.values?.reason ?? ""} placeholder="Contoh: Harga naik mulai bulan ini" help="Tersimpan di riwayat item." error={bad("reason")} />
            </FormSection>
          )}
        </>
      )}>
        <FormSection title="Umum" description="Nama dan harga item ini." stacked>
          {itemId ? (
            <><input type="hidden" name="item" value={itemId} /><input type="hidden" name="seen" value={seen ?? ""} /></>
          ) : (
            <div className={TWO}>
              <Field label="Jenis" help="Layanan dibuka di Tambah Layanan.">
                {(c) => (
                  <FormSelect {...c} name="kind" value={kind} onChange={(e) => (e.target.value === "service" ? router.push("/layanan/baru") : setKind(e.target.value))}>
                    {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </FormSelect>
                )}
              </Field>
              <TextField name="code" label="Kode" lock="uppercaseCode" value={state.values?.code ?? ""} placeholder="Contoh: FACIAL-ACNE" help="Huruf besar, angka, tanda hubung; tidak bisa diubah." error={bad("code")} />
            </div>
          )}
          <TextField name="name" label="Nama" value={v("name")} placeholder={pack ? "Contoh: Paket Facial 5 Sesi" : "Tulis nama item"} error={bad("name")} />
          <RupiahField name="normal_price" label="Harga normal (Rp)" value={v("normal_price")} placeholder="Contoh: 350.000" help={kind === "material" ? "Wajib diisi, tetapi bahan tidak dijual ke pasien." : kind === "package" ? "Lebih dari Rp0." : undefined} error={bad("normal_price")} />
          <ScopeTicks value={state.values ? (state.values.commission_scope ?? "").split("\n") : initial.commission_scope} />
        </FormSection>
        {goods && <StockFields may={stock} values={state.values} bad={bad} />}
        {pack && (
          <FormSection title="Aturan paket" stacked>
            <div className={TWO}>
              <TextField name="validity_days" label="Masa berlaku paket (hari)" value={v("validity_days")} placeholder="Contoh: 180" lock="digits" help={defaults ? `30 sampai 1095 hari. Kosongkan untuk ikut aturan klinik: ${defaults.days} hari.` : "30 sampai 1095 hari."} error={bad("validity_days")} />
              <TextField name="min_dp_pct" label="DP minimal paket (%)" value={v("min_dp_pct")} placeholder="Contoh: 30" lock="digits" help={defaults ? `Kosongkan untuk ikut aturan klinik: ${defaults.dpPct ? `${defaults.dpPct}%` : "tidak ada"}.` : undefined} error={bad("min_dp_pct")} />
            </div>
            <Tick name="installments_allowed" value="1" defaultChecked={on("installments_allowed")}>Boleh dicicil</Tick>
            {defaults?.instalments && <p className={FIELD_HINT}>Aturan klinik membolehkan cicilan untuk semua paket, juga bila ini tidak dicentang.</p>}
          </FormSection>
        )}
        {showClinical && !clinicalClosed && <FormSection title="Data klinis" description={CLINICAL_NOTE} stacked>{clinicalFields}</FormSection>}
        {showClinical && clinicalClosed && (
          <OptionalGroup id="data-klinis" title="Data klinis" filled holds={CLINICAL.some((k) => has(clinical[k])) ? "terisi" : "belum diisi"} open={CLINICAL.some((k) => bad(k))} note={CLINICAL_NOTE}>{clinicalFields}</OptionalGroup>
        )}
      </FormColumns>
      {!pack && <Stored initial={initial} names={["validity_days", "min_dp_pct", "installments_allowed"]} />}
      {!showExtras && <Stored initial={initial} names={["control_count", "control_validity_days", "booking_dp_enabled", "booking_dp_amount"]} />}
      {!showClinical && <Stored initial={initial} names={[...CLINICAL]} />}
      {!itemId && <input type="hidden" name="reason" value="Item baru" />}
      <FormEnd answer={state} cancelHref={cancelHref} pending={pending} note={changed ? "Perlu review Penanggung Jawab Klinik sebelum aktif." : undefined}>{changed ? "Minta Review" : "Simpan"}</FormEnd>
    </form>
  );
}

export function WithdrawPending({ ctx, itemId, approvalId }: { ctx: RenderedContext; itemId: string; approvalId: string }) {
  const [state, action, pending] = useActionState<KatalogState, FormData>(withdrawAction, {});
  return (
    <form action={action} className="grid gap-2" aria-label="Tarik ajuan perubahan">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="item" value={itemId} />
      <input type="hidden" name="approval" value={approvalId} />
      <div><SubmitButton variant="outline" pendingLabel="Menarik…" aria-disabled={pending}>Tarik Ajuan</SubmitButton></div>
      <FormNotice answer={state} />
    </form>
  );
}
