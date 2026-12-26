"use client";
// The sheets of a device's life (GF-6): put on or change a head, take it off, compare with the machine's counter, the details of a repair, a service trip, the move.
import { ArrowRightLeft, Gauge, PackageCheck, Plus, RefreshCw, ReceiptText, Truck } from "lucide-react";
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FileInput } from "../../../../components/ui/file-input";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormCombobox, FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { formatQtyId } from "../../../../modules/import/sheet";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { Head } from "../../../../modules/safety/device-life";
import { useSaid, useTyped } from "../../keluhan/typed";
import type { GoodsState } from "../../stok/run";
import { counterAction, headAction, headOffAction, moveAction, repairNoteAction, tripAction, tripBackAction } from "./life-actions";

type Of = { ctx: RenderedContext; branch: string; device: { id: string; label: string } };
const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 min-[700px]:grid-cols-2";
const num = new Intl.NumberFormat("id-ID");
const Hidden = ({ ctx, branch, device }: Of) => <><ContextFields ctx={ctx} /><input type="hidden" name="branch" value={branch} /><input type="hidden" name="device" value={device.id} /></>;

export function HeadSheet({ head, today, unit, hifu, ...of }: Of & { head?: Head; today: string; unit: string; hifu: boolean }) {
  const { s, act, typed } = useTyped<GoodsState>(headAction);
  return (
    <FormSheet label={head ? "Ganti Kepala" : "Pasang Kepala atau Kartrid"} buttonLabel={head ? `Ganti ${head.name}` : undefined} button={head ? "Ganti" : undefined} icon={head ? <RefreshCw aria-hidden="true" /> : <Plus aria-hidden="true" />} answer={s}
      note={head ? `${head.name} dilepas, yang baru mulai dihitung. Riwayatnya tetap ada.` : `${of.device.label}. ${unit === "garis" ? "Garis" : "Tembakan"} dihitung sendiri dari catatan sesi.`}>{(key, fresh) => (
      <form action={act} aria-label={head ? `Ganti ${head.name}` : "Pasang kepala atau kartrid"} className="grid min-w-0 gap-3">
        <Hidden {...of} />{key}{head && <input type="hidden" name="replaces" value={head.id} />}
        <div className={grid2}>
          <Field label="Nama" error={s.fields?.name}>{(c) => <input {...c} name="name" required minLength={2} maxLength={80} defaultValue={typed("name", head?.name)} placeholder={hifu ? "Contoh: Kartrid 4,5 mm" : "Contoh: Handpiece 1064"} className={FIELD_INPUT} />}</Field>
          <Field label={`Bagus untuk (${unit})`} optional help="Tertulis di kemasan. Manajer diingatkan saat tinggal 10 persen." error={s.fields?.rated}>{(c) => <FormInput {...c} lock="digits" maxLength={9} name="rated" defaultValue={typed("rated", head?.rated ? String(head.rated) : "")} placeholder="Contoh: 10000" />}</Field>
          <Field label="Ukuran (mm)" optional help={hifu ? "Isi bila ada beberapa kartrid, supaya garisnya dihitung ke kartrid yang benar." : undefined} error={s.fields?.size}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="size" defaultValue={typed("size", head?.size_mm ? formatQtyId(head.size_mm) : "")} placeholder="Contoh: 4,5" />}</Field>
          <Field label="Nomor seri" optional>{(c) => <input {...c} name="serial" maxLength={80} defaultValue={typed("serial")} placeholder="Contoh: HP-20831" className={FIELD_INPUT} />}</Field>
          <Field label="Batch" optional>{(c) => <input {...c} name="batch" maxLength={60} defaultValue={typed("batch")} placeholder="Contoh: B2611" className={FIELD_INPUT} />}</Field>
          <Field label={`Sudah terpakai (${unit})`} optional help="Untuk kepala yang tidak baru." error={s.fields?.start}>{(c) => <FormInput {...c} lock="digits" maxLength={9} name="start" defaultValue={typed("start")} placeholder="Contoh: 0" />}</Field>
          <Field label="Dipasang" error={s.fields?.installed_on}>{(c) => <FormDatePicker {...c} name="installed_on" max={today} defaultValue={typed("installed_on", today)} />}</Field>
          {head && <Field label="Alasan diganti" optional>{(c) => <input {...c} name="reason" maxLength={200} defaultValue={typed("reason")} placeholder="Contoh: sudah habis" className={FIELD_INPUT} />}</Field>}
        </div>
        {fresh && <FormNotice answer={s} />}<SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}
export function CounterSheet({ head, unit, ...of }: Of & { head: Head; unit: string }) {
  const { s, act, typed } = useTyped<GoodsState>(counterAction);
  return (
    <FormSheet label="Cocokkan Hitungan Mesin" buttonLabel={`Cocokkan hitungan ${head.name}`} button="Cocokkan" icon={<Gauge aria-hidden="true" />} answer={s} note={`${head.name}. Aplikasi menghitung ${num.format(head.used)} ${unit}.`}>{(key, fresh) => (
      <form action={act} aria-label={`Cocokkan hitungan ${head.name}`} className="grid min-w-0 gap-3">
        <Hidden {...of} />{key}<input type="hidden" name="head" value={head.id} /><input type="hidden" name="seen" value={head.used} />
        <Field label={`Angka di mesin (${unit})`} error={s.fields?.machine}>{(c) => <FormInput {...c} lock="digits" maxLength={9} name="machine" required defaultValue={typed("machine")} placeholder={`Contoh: ${head.used}`} />}</Field>
        <Field label="Alasan bila berbeda" optional error={s.fields?.reason} help="Hitungan berikutnya mulai dari angka mesin.">{(c) => <input {...c} name="reason" maxLength={200} defaultValue={typed("reason")} placeholder="Contoh: uji tembak teknisi" className={FIELD_INPUT} />}</Field>
        {fresh && <FormNotice answer={s} />}<SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}
export function HeadOffSheet({ head, ...of }: Of & { head: Head }) {
  const { s, act, typed } = useTyped<GoodsState>(headOffAction);
  return (
    <FormSheet label="Lepas Kepala" buttonLabel={`Lepas ${head.name}`} button="Lepas" answer={s} note={`${head.name} dilepas tanpa pengganti.`}>{(key, fresh) => (
      <form action={act} aria-label={`Lepas ${head.name}`} className="grid min-w-0 gap-3">
        <Hidden {...of} />{key}<input type="hidden" name="head" value={head.id} />
        <Field label="Alasan" error={s.fields?.reason}>{(c) => <input {...c} name="reason" required minLength={3} maxLength={200} defaultValue={typed("reason")} placeholder="Contoh: rusak, menunggu pengganti" className={FIELD_INPUT} />}</Field>
        {fresh && <FormNotice answer={s} />}<SheetButtons save="Lepas" />
      </form>
    )}</FormSheet>
  );
}
export function RepairNoteSheet({ entry, title, parts, expense, expenses, ...of }: Of & { entry: string; title: string; parts: string | null; expense: string | null; expenses: { id: string; name: string }[] }) {
  const { s, act, typed } = useTyped<GoodsState>(repairNoteAction);
  return (
    <FormSheet label={parts || expense ? "Ubah Rincian" : "Lengkapi Rincian"} buttonLabel={`Rincian ${title}`} button={parts || expense ? "Ubah" : "Lengkapi"} icon={<ReceiptText aria-hidden="true" />} answer={s} note={title}>{(key, fresh) => (
      <form action={act} aria-label={`Rincian ${title}`} className="grid min-w-0 gap-3">
        <Hidden {...of} />{key}<input type="hidden" name="entry" value={entry} />
        <Field label="Suku cadang" optional error={s.fields?.parts}>{(c) => <input {...c} name="parts" maxLength={500} defaultValue={typed("parts", parts ?? "")} placeholder="Contoh: lampu flash, selang pendingin" className={FIELD_INPUT} />}</Field>
        <Field label="Biaya" optional help="Catat dulu biayanya di Biaya Operasional, lalu pilih di sini.">{(c) => (
          <FormCombobox {...c} name="expense" defaultValue={typed("expense", expense ?? "")} searchPlaceholder="Cari biaya…"><option value="">Belum ada</option>{expenses.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</FormCombobox>
        )}</Field>
        <Field label="Nota atau laporan servis" optional help="PDF, JPG, atau PNG, paling besar 5 MB." error={s.fields?.file}>{(c) => <FileInput {...c} name="file" accept="application/pdf,image/jpeg,image/png" />}</Field>
        {fresh && <FormNotice answer={s} />}<SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}
export function TripSheet({ tomorrow, ...of }: Of & { tomorrow: string }) {
  const { s, act, typed } = useTyped<GoodsState>(tripAction);
  return (
    <FormSheet label="Dibawa Servis" icon={<Truck aria-hidden="true" />} answer={s} note="Alat tidak bisa dibooking sampai kembali. Janji yang memakainya muncul di Janji Terdampak.">{(key, fresh) => (
      <form action={act} aria-label="Alat dibawa servis" className="grid min-w-0 gap-3">
        <Hidden {...of} />{key}
        <Field label="Dibawa siapa" error={s.fields?.who}>{(c) => <input {...c} name="who" required minLength={2} maxLength={120} defaultValue={typed("who")} placeholder="Contoh: PT Servis Alat Medis" className={FIELD_INPUT} />}</Field>
        <Field label="Bisa dipakai lagi mulai" optional help="Kosongkan bila belum tahu." error={s.fields?.back}>{(c) => <FormDatePicker {...c} name="back" min={tomorrow} defaultValue={typed("back")} />}</Field>
        {fresh && <FormNotice answer={s} />}<SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}
export function TripBack({ trip, ...of }: Of & { trip: string }) {
  const [s, act] = useActionState<GoodsState, FormData>(useSaid<GoodsState>(tripBackAction), {});
  return (
    <form action={act} aria-label="Alat sudah kembali" className="grid min-w-0 gap-2">
      <Hidden {...of} /><Key key={s.n ?? 0} /><input type="hidden" name="trip" value={trip} />
      <FormNotice answer={s} /><SubmitButton variant="outline" size="sm" className="justify-self-start" pendingLabel="Mencatat…"><PackageCheck aria-hidden="true" />Sudah Kembali</SubmitButton>
    </form>
  );
}
export function MoveSheet({ branches, ...of }: Of & { branches: { id: string; name: string }[] }) {
  const { s, act, typed } = useTyped<GoodsState>(moveAction);
  return (
    <FormSheet label="Pindah Cabang" icon={<ArrowRightLeft aria-hidden="true" />} answer={s} note={`${of.device.label} tidak bisa dibooking lagi di cabang ini. Kartu, jadwal, kepala, dan hitungannya ikut pindah.`}>{(key, fresh) => (
      <form action={act} aria-label="Pindahkan alat ke cabang lain" className="grid min-w-0 gap-3">
        <Hidden {...of} />{key}
        <Field label="Pindah ke" error={s.fields?.to}>{(c) => <FormSelect {...c} name="to" required defaultValue={typed("to")}><option value="">Pilih cabang</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</FormSelect>}</Field>
        <Field label="Alasan" error={s.fields?.reason}>{(c) => <input {...c} name="reason" required minLength={3} maxLength={200} defaultValue={typed("reason")} placeholder="Contoh: dipakai bergantian" className={FIELD_INPUT} />}</Field>
        {fresh && <FormNotice answer={s} />}<div className="flex min-w-0 flex-wrap gap-2"><Button type="submit">Pindahkan Alat</Button></div>
      </form>
    )}</FormSheet>
  );
}
