"use client";
// The forms of Kartu Alat: the report (a page of its own), Sudah Bisa Dipakai and Ubah Kartu (sheets). What was typed survives a refusal (keluhan/typed.ts).
import { PencilLine, Wrench } from "lucide-react";
import Link from "next/link";
import { useId } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormColumns, FormFoot, FormGuide, FormRow, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormCombobox } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_INPUT, FIELD_LABEL, FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { Key } from "../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { DeviceCard, DeviceReport } from "../../../../modules/safety/devices";
import { useSaid, useTyped } from "../../keluhan/typed";
import { cardAction, type DeviceState, repairAction, reportAction } from "./actions";

const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 min-[700px]:grid-cols-2";

export function ReportForm({ ctx, branch, devices, device, back }: { ctx: RenderedContext; branch: string; devices: { id: string; name: string }[]; device?: string; back: string }) {
  const id = useId();
  const { s, act, typed } = useTyped<DeviceState>(reportAction);
  return (
    <form action={act} aria-label="Laporkan alat bermasalah" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      <input type="hidden" name="branch" value={branch} />
      <FormColumns side={<FormGuide title="Setelah laporan disimpan" items={[
        ...(ctx.r === "manager" ? [] : ["Manajer cabang langsung mendapat pemberitahuan."]), // a manager is not told of an own report
        "Alat yang tidak bisa dipakai ditandai, dan janji yang memakainya muncul di Janji Terdampak.",
        "Setelah diperbaiki, buka kartu alat lalu pilih Sudah Bisa Dipakai.",
      ]} />}>
        <FormSection title="Masalah alat">
          <Field label="Alat" error={s.fields?.device}>{(c) => (
            <FormCombobox {...c} name="device" required defaultValue={typed("device", device)} searchPlaceholder="Cari alat…">
              <option value="" disabled>Pilih alat</option>
              {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </FormCombobox>
          )}</Field>
          <Field label="Apa yang bermasalah" help="Tulis yang terlihat atau terdengar. Jangan tulis nama pasien." error={s.fields?.problem}>{(c) => (
            <textarea {...c} name="problem" required minLength={3} maxLength={500} rows={4} defaultValue={typed("problem")} placeholder="Contoh: layar mati setelah 10 menit, muncul kode E05" className={FIELD_TEXTAREA} />
          )}</Field>
          <FormRow label="Masih bisa dipakai?">
            <span id={`${id}-u`} className="sr-only">Masih bisa dipakai?</span>
            <FormSegmented name="usable" required defaultValue={typed("usable")} aria-labelledby={`${id}-u`} options={[{ value: "yes", label: "Masih bisa" }, { value: "no", label: "Tidak bisa" }]} />
          </FormRow>
        </FormSection>
      </FormColumns>
      <FormNotice answer={s} />
      <FormFoot>
        <Button asChild variant="outline"><Link href={back}>Batal</Link></Button>
        <SubmitButton pendingLabel="Menyimpan…">Simpan Laporan</SubmitButton>
      </FormFoot>
    </form>
  );
}

export function RepairForm({ ctx, device, open }: { ctx: RenderedContext; device: DeviceCard; open: DeviceReport[] }) {
  const id = useId();
  const { s, act, typed } = useTyped<DeviceState>(useSaid(repairAction));
  return (
    <FormSheet label="Sudah Bisa Dipakai" note={open.length > 1 ? `${device.label} · ${open.length} laporan ditutup sekaligus.` : device.label} icon={<Wrench aria-hidden="true" />} prominent answer={s}>{(key, fresh) => (
      <form action={act} aria-label={`Sudah bisa dipakai, ${device.label}`} className="grid min-w-0 gap-4">
        <ContextFields ctx={ctx} />{key}
        <input type="hidden" name="branch" value={device.branch_id} /><input type="hidden" name="device" value={device.id} />
        {open.map((r) => <input key={r.id} type="hidden" name="seen" value={r.id} />)}
        <div className={grid2}>
          <Field label="Diperbaiki oleh" error={s.fields?.repaired_by}>{(c) => (
            <input {...c} name="repaired_by" required minLength={2} maxLength={120} defaultValue={typed("repaired_by", device.card?.technician_name ?? "")} placeholder="Nama teknisi, perusahaan servis, atau staf" className={FIELD_INPUT} />
          )}</Field>
          <div className="grid min-w-0 content-start gap-2">
            <span id={`${id}-r`} className={FIELD_LABEL}>Hasil</span>
            <FormSegmented name="result" required defaultValue={typed("result", "ok")} aria-labelledby={`${id}-r`} options={[{ value: "ok", label: "Baik" }, { value: "adjusted", label: "Disetel ulang" }]} />
          </div>
        </div>
        <Field label="Yang dikerjakan" optional error={s.fields?.note}>{(c) => <input {...c} name="note" maxLength={500} defaultValue={typed("note")} placeholder="Contoh: kabel handpiece diganti" className={FIELD_INPUT} />}</Field>
        <p className="m-0 text-sm text-muted-foreground">Dicatat di logbook sebagai perawatan hari ini. Tanggal jadwal perawatan rutin tidak berubah.</p>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}

export function CardForm({ ctx, device, today }: { ctx: RenderedContext; device: DeviceCard; today: string }) {
  const { s, act, typed } = useTyped<DeviceState>(cardAction);
  const c0 = device.card;
  return (
    <FormSheet label={c0 ? "Ubah Kartu" : "Lengkapi Kartu"} note={`${device.label}. Semua isian boleh kosong.`} icon={<PencilLine aria-hidden="true" />} answer={s}>{(key, fresh) => (
      <form action={act} aria-label={`Kartu ${device.label}`} className="grid min-w-0 gap-4">
        <ContextFields ctx={ctx} />{key}
        <input type="hidden" name="branch" value={device.branch_id} /><input type="hidden" name="device" value={device.id} /><input type="hidden" name="version" value={c0?.version ?? 0} />
        <div className={grid2}>
          <Field label="Nomor seri">{(c) => <input {...c} name="serial_no" maxLength={80} defaultValue={typed("serial_no", c0?.serial_no ?? "")} placeholder="Contoh: SN-20831" className={FIELD_INPUT} />}</Field>
          <Field label="Nomor izin edar" help="Tertulis di label alat atau di brosurnya.">{(c) => <input {...c} name="permit_no" maxLength={80} defaultValue={typed("permit_no", c0?.permit_no ?? "")} placeholder="Contoh: KEMENKES RI AKL 20901234567" className={FIELD_INPUT} />}</Field>
          <Field label="Tanggal beli" error={s.fields?.bought_on}>{(c) => <FormDatePicker {...c} name="bought_on" max={today} defaultValue={typed("bought_on", c0?.bought_on ?? "")} />}</Field>
          <Field label="Garansi sampai" help="Manajer diingatkan 30 hari sebelumnya." error={s.fields?.warranty_until}>{(c) => <FormDatePicker {...c} name="warranty_until" defaultValue={typed("warranty_until", c0?.warranty_until ?? "")} />}</Field>
          <Field label="Teknisi atau perusahaan servis" error={s.fields?.technician_name}>{(c) => <input {...c} name="technician_name" maxLength={120} defaultValue={typed("technician_name", c0?.technician_name ?? "")} placeholder="Contoh: PT Servis Alat Medis" className={FIELD_INPUT} />}</Field>
          <Field label="Telepon teknisi" error={s.fields?.technician_phone}>{(c) => <input {...c} name="technician_phone" type="tel" maxLength={20} defaultValue={typed("technician_phone", c0?.technician_phone ?? "")} placeholder="Contoh: 0812 3456 7890" className={FIELD_INPUT} />}</Field>
        </div>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan Kartu" />
      </form>
    )}</FormSheet>
  );
}
