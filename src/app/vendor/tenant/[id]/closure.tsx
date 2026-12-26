"use client";
// A clinic that leaves: hand its data back, then close it (0404). The database refuses a closure without an export the clinic took since it
// began to leave, unless the reason and how and when it was told are written; another platform owner reads them and decides.
import { useRef, useState } from "react";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { NativeSelect } from "../../../../components/ui/native-select";
import { ConfirmButton } from "../../_lib/confirm-button";
import { usePost } from "../../_lib/use-post";
import s from "../../_lib/console.module.css";

export type Handover = {
  since: string; days: number; taken: boolean; running: boolean; openBills: number | null;
  export: { at: string; files: number | null; downloads: number; checksum: boolean; available: boolean } | null;
};

export function ClosureSection({ tenantId, h, today, sinceDay, canAsk }: { tenantId: string; h: Handover; today: string; sinceDay: string; canAsk: boolean }) {
  const form = useRef<HTMLFormElement>(null);
  const [without, setWithout] = useState(false);
  const { busy, run, alert } = usePost();
  return (
    <section className={s.section} aria-labelledby="serah">
      <h2 id="serah" className={s.sectionTitle}>Penyerahan data dan penutupan</h2>
      <div className={s.box}>
        <p className={s.boxText}>
          <strong>{h.taken ? "Data sudah diunduh klinik. Klinik bisa ditutup." : h.export ? "Data sudah siap, tetapi belum diunduh klinik." : h.running ? "Data klinik sedang disiapkan." : "Klinik belum meminta salinan datanya."}</strong>{" "}
          {!h.taken && "Minta Owner membuka Ekspor Data Klinik, lalu mengunduh semua berkasnya."}
        </p>
        <p className={s.boxMuted}>Penutupan mengakhiri akses klinik dan tidak menghapus apa pun. Rekam medis disimpan paling sedikit 25 tahun sejak kunjungan terakhir pasien (Permenkes 24 Tahun 2022, Pasal 39).</p>
      </div>
      <dl className={s.facts}>
        <div><dt>Mulai keluar</dt><dd>{h.since} ({h.days} hari)</dd></div>
        <div><dt>Salinan data</dt><dd>{h.export ? `${h.export.files ?? "Sejumlah"} berkas, selesai ${h.export.at}` : h.running ? "Sedang disiapkan" : "Belum ada"}</dd></div>
        {h.export && <div><dt>Diunduh klinik</dt><dd>{h.export.downloads > 0 ? `${h.export.downloads} kali` : "Belum"}</dd></div>}
        {h.export && <div><dt>Daftar pemeriksa berkas</dt><dd>{h.export.checksum ? "Disertakan" : "Tidak ada"}</dd></div>}
        {h.openBills !== null && <div><dt>Tagihan server terbuka</dt><dd>{h.openBills === 0 ? "Tidak ada" : `${h.openBills} tagihan, tidak menghalangi penutupan`}</dd></div>}
      </dl>
      {canAsk && (
        <form ref={form} method="post" className={s.form} aria-labelledby="serah" onSubmit={(e) => e.preventDefault()}>
          {!h.taken && (
            <label className={s.check}>
              <input type="checkbox" checked={without} onChange={(e) => setWithout(e.target.checked)} /> Tutup tanpa salinan data
            </label>
          )}
          {!h.taken && without && (
            <>
              <div className={s.field}>
                <label className={s.label} htmlFor="tutup-tanpa">Kenapa tidak ada salinan data</label>
                <textarea className={s.input} id="tutup-tanpa" name="noExport" rows={2} minLength={10} maxLength={500} placeholder="Contoh: Owner menulis tidak memerlukan salinan" required />
              </div>
              <div className={s.row2}>
                <div className={s.field}>
                  <label className={s.label} htmlFor="tutup-lewat">Klinik diberi tahu lewat</label>
                  <NativeSelect id="tutup-lewat" name="toldBy" defaultValue="" required>
                    <option value="" disabled>Pilih</option>
                    <option value="letter">Surat</option>
                    <option value="email">Email</option>
                    <option value="whatsapp">WhatsApp</option>
                    <option value="phone">Telepon</option>
                    <option value="meeting">Bertemu langsung</option>
                  </NativeSelect>
                </div>
                <div className={s.field}>
                  <label className={s.label} htmlFor="tutup-tanggal">Tanggal diberi tahu</label>
                  <FormDatePicker id="tutup-tanggal" name="toldOn" min={sinceDay} max={today} required />
                </div>
              </div>
            </>
          )}
          {(h.taken || without) && (
            <>
              <div className={s.field}>
                <label className={s.label} htmlFor="tutup-alasan">Alasan penutupan</label>
                <input className={s.input} id="tutup-alasan" name="reason" minLength={10} maxLength={500} placeholder="Contoh: Kontrak berakhir dan data sudah diserahkan" required />
              </div>
              {alert}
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
            </>
          )}
        </form>
      )}
      {!canAsk && <div className={s.box}><p className={s.boxMuted}>Penutupan diajukan satu Pemilik Platform dan disetujui Pemilik Platform lain.</p></div>}
    </section>
  );
}
