"use client";
// Tambah Platform, its switch, Tambah Penawaran and Akhiri (MF-6).
import { Plus } from "lucide-react";
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormCombobox } from "../../../../components/ui/form-select";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../kasir/confirm";
import { addPlatformAction, createOfferAction, endOfferAction, type PlatformState, switchPlatformAction } from "./actions";

export function AddPlatform({ ctx }: { ctx: RenderedContext }) {
  const [s, act] = useActionState<PlatformState, FormData>(addPlatformAction, {});
  return (
    <FormSheet label="Tambah Platform" prominent icon={<Plus aria-hidden="true" />} answer={s} note="Kasir langsung bisa menerima voucher platform ini. Uangnya masuk saat platform mencairkannya ke klinik.">
      {(key, fresh) => (
        <form action={act} aria-label="Tambah platform voucher" key={`a${s.n ?? 0}`} className="grid min-w-0 gap-4">
          <ContextFields ctx={ctx} />{key}
          <Field label="Nama platform">{(c) => <FormInput {...c} name="name" maxLength={30} defaultValue={fresh ? s.values?.name : undefined} placeholder="Contoh: Traveloka" required />}</Field>
          {fresh && s.error && <FormNotice answer={s} />}
          <SheetButtons save="Simpan Platform" />
        </form>
      )}
    </FormSheet>
  );
}

export function SwitchPlatform({ ctx, id, name, active }: { ctx: RenderedContext; id: string; name: string; active: boolean }) {
  const [s, act, pending] = useActionState<PlatformState, FormData>(switchPlatformAction, {});
  return (
    <form action={act} aria-label={`${active ? "Matikan" : "Nyalakan"} ${name}`} className="grid min-w-0 justify-items-start gap-2">
      <ContextFields ctx={ctx} /><input type="hidden" name="platform" value={id} /><input type="hidden" name="on" value={active ? "0" : "1"} />
      <ConfirmSubmit label={active ? "Matikan" : "Nyalakan"} ariaLabel={`${active ? "Matikan" : "Nyalakan"} ${name}`} pending={pending} variant="outline"
        ask={active ? `Matikan ${name}? Kasir tidak menerima vouchernya lagi. Pencairan yang belum masuk tetap bisa dicatat Keuangan.` : `Nyalakan ${name}? Kasir bisa menerima vouchernya lagi.`} />
      <FormNotice answer={s} />
    </form>
  );
}

export function AddOffer({ ctx, platform, name, treatments }: { ctx: RenderedContext; platform: string; name: string; treatments: { id: string; name: string }[] }) {
  const [s, act] = useActionState<PlatformState, FormData>(createOfferAction, {});
  return (
    <FormSheet label={`Tambah Penawaran ${name}`} button="Tambah Penawaran" buttonLabel={`Tambah Penawaran ${name}`} icon={<Plus aria-hidden="true" />} answer={s} note="Yang dijual di platform, supaya kasir tidak mengetik potongannya sendiri. Harga tidak bisa diubah setelah disimpan. Untuk harga baru, akhiri yang lama lalu buat lagi.">
      {(key, fresh) => (
        <form action={act} aria-label={`Tambah penawaran ${name}`} key={`o${s.n ?? 0}`} className="grid min-w-0 gap-4">
          <ContextFields ctx={ctx} />{key}<input type="hidden" name="platform" value={platform} />
          <Field label="Nama di platform">{(c) => <FormInput {...c} name="name" maxLength={120} defaultValue={fresh ? s.values?.name : undefined} placeholder="Contoh: Facial Hydrating 60 menit" required />}</Field>
          <Field label="Tindakan atau paket di klinik">
            {(c) => (
              <FormCombobox {...c} name="item" defaultValue={fresh ? s.values?.item : ""} searchPlaceholder="Cari tindakan…">
                <option value="">Pilih tindakan atau paket</option>
                {treatments.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </FormCombobox>
            )}
          </Field>
          <Field label="Harga di platform (Rp)" help="Harga yang dibayar pasien di platform, sebelum potongan platform.">{(c) => <FormInput {...c} name="price" lock="rupiah" preview="rupiah" defaultValue={fresh ? s.values?.price : undefined} placeholder="Contoh: 250.000" required className="tabular-nums" />}</Field>
          {fresh && s.error && <FormNotice answer={s} />}
          <SheetButtons save="Simpan Penawaran" />
        </form>
      )}
    </FormSheet>
  );
}

export function EndOffer({ ctx, offer, name }: { ctx: RenderedContext; offer: string; name: string }) {
  const [s, act, pending] = useActionState<PlatformState, FormData>(endOfferAction, {});
  return (
    <form action={act} aria-label={`Akhiri ${name}`} className="grid min-w-0 justify-items-end gap-2">
      <ContextFields ctx={ctx} /><input type="hidden" name="offer" value={offer} />
      <ConfirmSubmit label="Akhiri" ariaLabel={`Akhiri ${name}`} pending={pending} variant="outline" ask={`Akhiri ${name}? Kasir tidak bisa memilihnya lagi. Tagihan yang sudah memakainya tidak berubah.`} />
      <FormNotice answer={s} />
    </form>
  );
}
