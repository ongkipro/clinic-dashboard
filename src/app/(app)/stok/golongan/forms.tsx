"use client";
// Golongan Produk forms (P17): the group and pack data of one product, and the date from which an incomplete product is no longer sold.
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import type { Profile } from "../../../../modules/inventory/groups";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { type GroupFormState, profileAction, rulesAction } from "./actions";
import { GROUP_LABEL, GROUPS } from "./labels";

const Tick = ({ name, on, children }: { name: string; on: boolean; children: string }) => (
  <label className="flex min-h-[var(--target)] min-w-0 items-center gap-3 text-sm">
    <input type="checkbox" name={name} defaultChecked={on} className="size-5 shrink-0 accent-primary" /><span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
  </label>
);

export function ProfileForm({ ctx, p }: { ctx: RenderedContext; p: Profile }) {
  const [s, act] = useActionState<GroupFormState, FormData>(profileAction, {});
  const v = s.values;
  const text = (k: "maker" | "form" | "strength" | "pack_content") => v?.[k] ?? p[k] ?? "";
  return (
    <FormSheet label="Atur Golongan" buttonLabel={`Atur golongan ${p.name}`} answer={s}
      note={`${p.name}${p.registration_no ? `, nomor izin edar ${p.registration_no}` : ", nomor izin edar belum dicatat"}. Perubahan disimpan sebagai catatan baru.`}>{(key, fresh) => (
      <form action={act} key={`g${s.n ?? 0}`} aria-label={`Golongan ${p.name}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="item" value={p.item_id} />
        <Field label="Golongan" help={p.suggested && !p.group ? `Usulan dari nomor izin edar: ${GROUP_LABEL[p.suggested]}.` : undefined}>{(c) => (
          <FormSelect {...c} name="group" required defaultValue={v?.group ?? p.group ?? p.suggested ?? ""}>
            <option value="" disabled>Pilih golongan</option>
            {GROUPS.map((g) => <option key={g} value={g}>{GROUP_LABEL[g]}</option>)}
          </FormSelect>
        )}</Field>
        <div className="grid min-w-0 gap-3 min-[700px]:grid-cols-2">
          <Field label="Produsen" optional>{(c) => <FormInput {...c} name="maker" lock="none" maxLength={120} defaultValue={text("maker")} placeholder="Nama pabrik di kemasan" />}</Field>
          <Field label="Bentuk sediaan" optional>{(c) => <FormInput {...c} name="form" lock="none" maxLength={60} defaultValue={text("form")} placeholder="Contoh: krim, tablet" />}</Field>
          <Field label="Kekuatan" optional>{(c) => <FormInput {...c} name="strength" lock="none" maxLength={60} defaultValue={text("strength")} placeholder="Contoh: 0,05%" />}</Field>
          <Field label="Isi kemasan" optional>{(c) => <FormInput {...c} name="pack_content" lock="none" maxLength={60} defaultValue={text("pack_content")} placeholder="Contoh: 10 g" />}</Field>
        </div>
        <Tick name="injectable" on={v ? v.injectable === "on" : p.injectable}>Produk ini disuntikkan. Pemusnahannya selalu perlu persetujuan kedua.</Tick>
        {!p.registration_no && <Tick name="no_pack_number" on={v ? v.no_pack_number === "on" : p.no_pack_number}>Kemasannya tidak mencantumkan nomor izin edar. Tahan semua batch.</Tick>}
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan Golongan" />
      </form>
    )}</FormSheet>
  );
}

export function RulesForm({ ctx, today, suggested, current, canEnd }: { ctx: RenderedContext; today: string; suggested: string; current: string | null; canEnd: boolean }) {
  const [s, act] = useActionState<GroupFormState, FormData>(rulesAction, {});
  return (
    <FormSheet label={current ? "Ubah Tanggal Mulai" : "Tetapkan Tanggal Mulai"} answer={s}
      note="Mulai tanggal ini produk tanpa golongan atau nomor izin edar tidak dapat dijual, dan obat hanya diserahkan setelah lama pakainya diisi.">{(key, fresh) => (
      <form action={act} key={`t${s.n ?? 0}`} aria-label="Tanggal mulai aturan" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}
        <Field label="Berlaku mulai" help="Beri waktu sekitar 30 hari untuk melengkapi produk yang sudah ada.">{(c) => <FormDatePicker {...c} name="starts_on" required min={today} defaultValue={s.values?.starts_on ?? current ?? suggested} />}</Field>
        {canEnd && current && <label className="flex min-h-[var(--target)] min-w-0 items-center gap-3 text-sm"><input type="checkbox" name="end" value="1" className="size-5 shrink-0 accent-primary" /><span>Hentikan aturan ini mulai tanggal di atas</span></label>}
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan Tanggal" />
      </form>
    )}</FormSheet>
  );
}
