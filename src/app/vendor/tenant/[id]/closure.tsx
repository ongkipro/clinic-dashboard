"use client";
// A clinic that leaves: hand its data back, then close it (0404). The database refuses a closure without an export the clinic took since it
// began to leave, unless the reason and how and when it was told are written; another platform owner reads them and decides.
import { useRef, useState } from "react";
import { Facts } from "../../../../components/templates/facts";
import { FormSection } from "../../../../components/templates/form-page";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { NativeSelect } from "../../../../components/ui/native-select";
import { Textarea } from "../../../../components/ui/textarea";
import { ConfirmButton } from "../../_lib/confirm-button";
import { usePost } from "../../_lib/use-post";
import { ACTIONS, CHECK, FORM, MUTED, TEXT } from "../parts";

export type Handover = {
  since: string; days: number; taken: boolean; running: boolean; openBills: number | null;
  export: { at: string; files: number | null; downloads: number; checksum: boolean; available: boolean } | null;
};

export function ClosureSection({ tenantId, h, today, sinceDay, canAsk }: { tenantId: string; h: Handover; today: string; sinceDay: string; canAsk: boolean }) {
  const form = useRef<HTMLFormElement>(null);
  const [without, setWithout] = useState(false);
  const { busy, run, alert } = usePost();
  return (
    <FormSection id="serah" title="Penyerahan data dan penutupan" stacked>
      <p className={TEXT}>
        <strong>{h.taken ? "Data sudah diunduh klinik. Klinik bisa ditutup." : h.export ? "Data sudah siap, tetapi belum diunduh klinik." : h.running ? "Data klinik sedang disiapkan." : "Klinik belum meminta salinan datanya."}</strong>{" "}
        {!h.taken && "Minta Owner membuka Ekspor Data Klinik, lalu mengunduh semua berkasnya."}
      </p>
      <p className={MUTED}>Penutupan mengakhiri akses klinik dan tidak menghapus apa pun. Rekam medis disimpan paling sedikit 25 tahun sejak kunjungan terakhir pasien (Permenkes 24 Tahun 2022, Pasal 39).</p>
      <Facts rows={[
        ["Mulai keluar", `${h.since} (${h.days} hari)`],
        ["Salinan data", h.export ? `${h.export.files ?? "Sejumlah"} berkas, selesai ${h.export.at}` : h.running ? "Sedang disiapkan" : "Belum ada"],
        h.export && ["Diunduh klinik", h.export.downloads > 0 ? `${h.export.downloads} kali` : "Belum"],
        h.export && ["Daftar pemeriksa berkas", h.export.checksum ? "Disertakan" : "Tidak ada"],
        h.openBills !== null && ["Tagihan server terbuka", h.openBills === 0 ? "Tidak ada" : `${h.openBills} tagihan, tidak menghalangi penutupan`],
      ]} />
      {canAsk && (
        <form ref={form} method="post" className={FORM} aria-label="Penyerahan data dan penutupan" onSubmit={(e) => e.preventDefault()}>
          {!h.taken && (
            <label className={CHECK}>
              <input type="checkbox" checked={without} onChange={(e) => setWithout(e.target.checked)} /> Tutup tanpa salinan data
            </label>
          )}
          {!h.taken && without && (
            <>
              <Field id="tutup-tanpa" label="Kenapa tidak ada salinan data">
                {(c) => <Textarea {...c} name="noExport" rows={2} minLength={10} maxLength={500} placeholder="Contoh: Owner menulis tidak memerlukan salinan" required />}
              </Field>
              <Field id="tutup-lewat" label="Klinik diberi tahu lewat">
                {(c) => (
                  <NativeSelect {...c} name="toldBy" defaultValue="" required>
                    <option value="" disabled>Pilih</option>
                    <option value="letter">Surat</option>
                    <option value="email">Email</option>
                    <option value="whatsapp">WhatsApp</option>
                    <option value="phone">Telepon</option>
                    <option value="meeting">Bertemu langsung</option>
                  </NativeSelect>
                )}
              </Field>
              <Field id="tutup-tanggal" label="Tanggal diberi tahu">
                {(c) => <FormDatePicker id={c.id} name="toldOn" min={sinceDay} max={today} required />}
              </Field>
            </>
          )}
          {(h.taken || without) && (
            <>
              <Field id="tutup-alasan" label="Alasan penutupan">
                {(c) => <FormInput {...c} name="reason" minLength={10} maxLength={500} placeholder="Contoh: Kontrak berakhir dan data sudah diserahkan" required />}
              </Field>
              {alert}
              <div className={ACTIONS}>
                <ConfirmButton
                  label="Ajukan Penutupan"
                  question="Ajukan penutupan klinik ini? Setelah Pemilik Platform lain menyetujui, semua akses klinik berakhir dan tidak bisa dibuka lagi."
                  busy={busy}
                  check={() => form.current!.reportValidity()}
                  onConfirm={() => {
                    const f = new FormData(form.current!);
                    run("closure-request", { tenantId, reason: String(f.get("reason") ?? "").trim(), noExport: String(f.get("noExport") ?? "").trim(), toldBy: f.get("toldBy") ?? "", toldOn: f.get("toldOn") ?? "" });
                  }}
                />
              </div>
            </>
          )}
        </form>
      )}
      {!canAsk && <p className={MUTED}>Penutupan diajukan satu Pemilik Platform dan disetujui Pemilik Platform lain.</p>}
    </FormSection>
  );
}
