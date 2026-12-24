"use client";
// Catat Sumber / Ubah Sumber (x-b-growth, 0377): one question; a new answer keeps the earlier one in the history.
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { SourceSelect } from "../../../../components/patients/source-fields";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { patientSourceAction, type VoucherFormState } from "./voucher-actions";

export function EditSource({ ctx, patient, current, recorded }: { ctx: RenderedContext; patient: string; current: string | null; recorded: boolean }) {
  const [s, act] = useActionState<VoucherFormState, FormData>(patientSourceAction, {});
  const label = current ? "Ubah Sumber" : "Catat Sumber";
  return (
    <FormSheet label={label} answer={s} note="Dari mana pasien pertama kali tahu klinik ini. Jawaban lama tetap tersimpan.">{(key, fresh) => (
      <form action={act} key={`s${s.n ?? 0}`} aria-label={label} className="grid min-w-0 gap-4">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="patient" value={patient} />
        <SourceSelect label="Tahu klinik dari mana?" value={(fresh ? s.values?.source : undefined) ?? current ?? ""} empty={recorded ? "Hapus jawaban" : "Belum ditanyakan"}
          help="Bila Rujukan, catat juga pengajaknya di bagian Diajak oleh." />
        {fresh && s.error && <FormNotice answer={s} />}
        <SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}
