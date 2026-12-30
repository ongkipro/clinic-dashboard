"use client";
// Templat Paket forms: the owner's family-sharing switch, and Hentikan Penjualan / Jual Lagi (0664, also on the page of the package), each with a required reason; the context and a per-mount key are posted.
import { CircleSlash, RotateCcw, Users } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { saleAction, type SaleState, sharingAction, type SharingState } from "./actions";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { Key } from "../../../../components/ui/form-key";

export function SharingForm({ ctx, item, enabled, name }: { ctx: RenderedContext; item: string; enabled: boolean; name: string }) {
  const [s, act, pending] = useActionState<SharingState, FormData>(sharingAction, {});
  const [reason, setReason] = useState(""); // outside the keyed form, so a refusal keeps what was typed
  // open since attempt n; a completed successful attempt after that closes the form (its notice stays), so the button always offers the
  // next change and the next open is a fresh form (derived, no effect)
  const [openedAt, setOpenedAt] = useState<number | null>(null);
  const open = openedAt !== null && !(s.ok && (s.n ?? 0) > openedAt);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (s.ok) toggle.current?.focus(); }, [s]); // the form closed with the pressed button in it
  const setOpen = (on: boolean) => { setOpenedAt(on ? (s.n ?? 0) : null); setReason(""); };
  return (
    // The button stays in the card's row of buttons; the form and the answer go under the row.
    <>
      <Button ref={toggle} type="button" variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Users aria-hidden="true" />
        {enabled ? "Matikan Berbagi Keluarga" : "Izinkan Berbagi Keluarga"}
      </Button>
      {open && (
        <form action={act} key={`s${s.n ?? 0}`} aria-label={`Berbagi keluarga ${name}`} className="grid min-w-0 basis-full gap-3">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="item" value={item} />
          <input type="hidden" name="enabled" value={enabled ? "0" : "1"} />
          <Field label="Alasan">
            {(c) => <FormInput {...c} lock="none" name="reason" autoFocus required minLength={3} maxLength={500} placeholder="Tulis alasan perubahan berbagi keluarga" value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>
          <SubmitButton variant="outline" size="sm" aria-disabled={pending} className="justify-self-end">Simpan</SubmitButton>
        </form>
      )}
      <FormNotice answer={s} className="basis-full" />
    </>
  );
}

export function SaleForm({ ctx, item, name, onSale }: { ctx: RenderedContext; item: string; name: string; onSale: boolean }) {
  const [s, act] = useActionState<SaleState, FormData>(saleAction, {});
  const label = onSale ? `Hentikan Penjualan ${name}` : `Jual Lagi ${name}`;
  const button = onSale ? "Hentikan Penjualan" : "Jual Lagi";
  const note = onSale
    ? "Paket ini tidak ditawarkan lagi di kasir, ke dokter, dan di promo, di semua cabang. Paket yang sudah dibeli pasien tetap berlaku, termasuk cicilan, berbagi keluarga, dan perpanjangannya."
    : "Paket ini bisa dijual lagi di semua cabang, dengan harga dan isi yang berlaku sekarang.";
  return (
    <FormSheet label={label} button={button} buttonLabel={label} icon={onSale ? <CircleSlash aria-hidden="true" /> : <RotateCcw aria-hidden="true" />} answer={s} note={note}>
      {(key, fresh) => (
        <form action={act} aria-label={label} key={`p${s.n ?? 0}`} className="grid min-w-0 gap-4">
          <ContextFields ctx={ctx} />{key}
          <input type="hidden" name="item" value={item} />
          <input type="hidden" name="on" value={onSale ? "0" : "1"} />
          <Field label="Alasan">
            {(c) => (
              <FormInput
                {...c}
                lock="none"
                name="reason"
                required
                minLength={3}
                maxLength={200}
                defaultValue={fresh ? s.values?.reason : undefined}
                placeholder={onSale ? "Contoh: diganti paket baru" : "Contoh: promo dibuka lagi"}
              />
            )}
          </Field>
          {fresh && s.error && <FormNotice answer={s} />}
          <SheetButtons save={onSale ? "Hentikan" : "Jual Lagi"} />
        </form>
      )}
    </FormSheet>
  );
}
