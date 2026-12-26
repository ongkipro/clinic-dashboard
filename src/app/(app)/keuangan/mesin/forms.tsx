"use client";
// Tambah Mesin, Tambah Penyedia, Ubah and the switch (MF-7).
import { Plus } from "lucide-react";
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { MACHINE_KIND, type Machine } from "../../../../modules/cashier/machines/model";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../kasir/confirm";
import { addMachineAction, type MesinState, setMachineAction, switchMachineAction } from "./actions";

const two = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 min-[700px]:grid-cols-2";
function Terms({ days, fee }: { days?: string; fee?: string }) {
  return (
    <div className={two}>
      <Field label="Biasanya cair setelah (hari)" optional help="Uang yang belum cair lewat dari ini ditandai.">{(c) => <FormInput {...c} lock="digits" name="days" maxLength={2} defaultValue={days} placeholder="Contoh: 1" className="tabular-nums" />}</Field>
      <Field label="Potongan biasanya (%)" optional help="Dari perjanjian dengan bank atau penyedia. Dipakai untuk membandingkan, tidak memotong apa pun.">{(c) => <FormInput {...c} name="fee" inputMode="decimal" maxLength={5} defaultValue={fee} placeholder="Contoh: 0,7" className="tabular-nums" />}</Field>
    </div>
  );
}

export function AddMachine({ ctx, branches }: { ctx: RenderedContext; branches: { id: string; name: string }[] }) {
  const [s, act] = useActionState<MesinState, FormData>(addMachineAction, {});
  return (
    <FormSheet label="Tambah Mesin" prominent icon={<Plus aria-hidden="true" />} answer={s} note="Satu untuk setiap mesin EDC dan setiap stiker QRIS di cabang.">
      {(key, fresh) => {
        const v = fresh ? s.values ?? {} : {};
        return (
          <form action={act} aria-label="Tambah mesin EDC atau QRIS" key={`a${s.n ?? 0}`} className="grid min-w-0 gap-4">
            <ContextFields ctx={ctx} />{key}
            <div className={two}>
              <Field label="Jenis">{(c) => <FormSelect {...c} name="kind" defaultValue={v.kind || "edc"} required><option value="edc">{MACHINE_KIND.edc}</option><option value="qris">Stiker QRIS</option></FormSelect>}</Field>
              {branches.length === 1 ? <input type="hidden" name="branch" value={branches[0].id} />
                : <Field label="Cabang">{(c) => <FormSelect {...c} name="branch" defaultValue={v.branch ?? ""} required><option value="">Pilih cabang</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</FormSelect>}</Field>}
              <Field label="Nama" help="Seperti kasir menyebutnya.">{(c) => <FormInput {...c} name="name" minLength={2} maxLength={40} defaultValue={v.name} placeholder="Contoh: EDC BCA meja depan" required />}</Field>
              <Field label="Bank atau penyedia" optional help="Terisi sendiri saat kasir memilih mesinnya.">{(c) => <FormInput {...c} name="bank" maxLength={40} defaultValue={v.bank} placeholder="Contoh: BCA" />}</Field>
            </div>
            <Terms days={v.days} fee={v.fee} />
            {fresh && s.error && <FormNotice answer={s} />}
            <SheetButtons save="Simpan Mesin" />
          </form>
        );
      }}
    </FormSheet>
  );
}

export function AddProvider({ ctx, providers }: { ctx: RenderedContext; providers: { kind: "paylater" | "voucher"; name: string }[] }) {
  const [s, act] = useActionState<MesinState, FormData>(addMachineAction, {});
  return (
    <FormSheet label="Tambah Penyedia" icon={<Plus aria-hidden="true" />} answer={s} note="Hari cair dan potongan paylater atau platform voucher, supaya uang yang terlambat cair terlihat.">
      {(key, fresh) => (
        <form action={act} aria-label="Tambah penyedia" key={`p${s.n ?? 0}`} className="grid min-w-0 gap-4">
          <ContextFields ctx={ctx} />{key}
          <Field label="Penyedia">{(c) => (
            <FormSelect {...c} name="provider" defaultValue={fresh ? s.values?.provider ?? "" : ""} required>
              <option value="">Pilih penyedia</option>
              {providers.map((p) => <option key={`${p.kind}:${p.name}`} value={`${p.kind}:${p.name}`}>{`${p.name} (${MACHINE_KIND[p.kind]})`}</option>)}
            </FormSelect>
          )}</Field>
          <Terms days={fresh ? s.values?.days : undefined} fee={fresh ? s.values?.fee : undefined} />
          {fresh && s.error && <FormNotice answer={s} />}
          <SheetButtons save="Simpan Penyedia" />
        </form>
      )}
    </FormSheet>
  );
}

export function EditMachine({ ctx, m }: { ctx: RenderedContext; m: Machine }) {
  const [s, act] = useActionState<MesinState, FormData>(setMachineAction, {});
  const own = { days: m.usual_days?.toString() ?? "", fee: m.fee_percent == null ? "" : String(Number(m.fee_percent)).replace(".", ",") };
  return (
    <FormSheet label={`Ubah ${m.name}`} button="Ubah" buttonLabel={`Ubah ${m.name}`} answer={s} note="Nama tidak bisa diubah, supaya catatan lama tetap jelas. Untuk mesin pengganti, matikan yang ini lalu tambah yang baru.">
      {(key, fresh) => (
        <form action={act} aria-label={`Ubah ${m.name}`} key={`e${s.n ?? 0}`} className="grid min-w-0 gap-4">
          <ContextFields ctx={ctx} />{key}<input type="hidden" name="machine" value={m.id} />
          <Terms days={fresh ? s.values?.days ?? own.days : own.days} fee={fresh ? s.values?.fee ?? own.fee : own.fee} />
          {fresh && s.error && <FormNotice answer={s} />}
          <SheetButtons save="Simpan Perubahan" />
        </form>
      )}
    </FormSheet>
  );
}

export function SwitchMachine({ ctx, m }: { ctx: RenderedContext; m: Machine }) {
  const [s, act, pending] = useActionState<MesinState, FormData>(switchMachineAction, {});
  const word = m.active ? "Matikan" : "Nyalakan";
  return (
    <form action={act} aria-label={`${word} ${m.name}`} className="grid min-w-0 justify-items-start gap-2">
      <ContextFields ctx={ctx} /><input type="hidden" name="machine" value={m.id} /><input type="hidden" name="on" value={m.active ? "0" : "1"} />
      <ConfirmSubmit label={word} ariaLabel={`${word} ${m.name}`} pending={pending} variant="outline"
        ask={m.active ? `Matikan ${m.name}? Kasir tidak bisa memilihnya lagi. Uang yang belum cair tetap bisa dicatat.` : `Nyalakan ${m.name}? Kasir bisa memilihnya lagi.`} />
      <FormNotice answer={s} />
    </form>
  );
}
