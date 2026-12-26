"use client";
// The written notice of a leak (UU 27/2022 Pasal 46, PP 33/2026 Pasal 114 to 118; words q-privacy C14a and C14b): one letter for the patients, one for the
// authority. Filled from the entry; the officer completes the words here and prints. Nothing typed on this page is stored.
import { useState } from "react";
import { PrintButton } from "../../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../../components/print/print-document";
import { SAVE_PDF } from "../../../../../../components/print/print-preview";
import { FormGuide, FormSection } from "../../../../../../components/templates/form-page";
import { Field } from "../../../../../../components/ui/field";
import { FormSelect } from "../../../../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_TEXTAREA } from "../../../../../../components/ui/form-styles";

const TO = { pasien: "Pasien yang datanya terdampak", lembaga: "Kementerian Komunikasi dan Digital" } as const;
const GAP = "........................................................................";
const STAY_ALERT = "Waspadai pesan atau telepon yang mengatasnamakan klinik. Jangan memberikan kode OTP, PIN, atau kata sandi.";
type Fields = "name" | "happened" | "data" | "how" | "response" | "advice" | "unknown" | "effect" | "affected" | "informed" | "processors" | "officer" | "contact" | "place";

export function BreachLetter({ legal, clinic, address, by, at, today, aware, data, how, affected, officer, contact }: {
  legal: string; clinic: string; address: string | null; by: string; at: string; today: string; aware: string; data: string; how: string; affected: string; officer: string; contact: string;
}) {
  const [to, setTo] = useState<keyof typeof TO>("pasien");
  const [v, setV] = useState<Record<Fields, string>>({
    name: "", happened: "", data, how, response: "", advice: STAY_ALERT, unknown: "", effect: "", affected, informed: "", processors: "", officer, contact, place: "",
  });
  const set = (k: Fields) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const area = (k: Fields, label: string, placeholder: string, help?: string) => (
    <Field label={label} help={help}>{(c) => <textarea {...c} rows={3} placeholder={placeholder} maxLength={2000} value={v[k]} onChange={set(k)} className={FIELD_TEXTAREA} />}</Field>
  );
  const line = (k: Fields, label: string, placeholder: string, help?: string) => (
    <Field label={label} help={help}>{(c) => <input {...c} placeholder={placeholder} value={v[k]} maxLength={200} onChange={set(k)} className={FIELD_INPUT} />}</Field>
  );
  const w = (k: Fields) => v[k].trim() || GAP;
  const patient = to === "pasien";
  const part = (n: number, title: string, body: string) => (
    <><p className="mt-3"><strong>{`${n}. ${title}`}</strong></p><p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{body}</p></>
  );
  return (
    // the words at the left, the sheet they fill at the right from t5; below it the words come first
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t5/page:grid-cols-[minmax(0,1fr)_minmax(0,54rem)]">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 print:hidden">
      <FormSection stacked title="Isi surat" description="Lengkapi, lalu cetak. Tulisan di sini tidak disimpan. Untuk pasien, jangan tulis nama atau data orang lain.">
        <Field label="Kepada" help={patient ? "Satu surat untuk satu pasien. Untuk pasien di bawah 18 tahun, tujukan kepada orang tua atau walinya." : "Alamat dan cara mengirimnya berubah dari waktu ke waktu. Lihat di komdigi.go.id sebelum mengirim, lalu simpan bukti kirimnya."}>
          {(c) => <FormSelect {...c} value={to} onChange={(e) => setTo(e.target.value as keyof typeof TO)}>{Object.entries(TO).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</FormSelect>}
        </Field>
        {patient ? line("name", "Nama penerima", "Nama lengkap pasien") : line("happened", "Waktu kejadian", "Contoh: 5 Januari 2027, sekitar pukul 14.00", "Tulis Belum diketahui kalau belum pasti.")}
        {area("data", "Data yang terdampak", "Contoh: nama, nomor HP, dan jadwal kunjungan")}
        {!patient && line("affected", "Perkiraan jumlah orang", "Contoh: sekitar 120 orang")}
        {area("how", "Kapan dan bagaimana terjadi", "Contoh: 5 Januari 2027, laptop staf hilang")}
        {!patient && area("effect", "Akibat yang mungkin timbul", "Contoh: orang dapat menerima pesan penipuan yang mengatasnamakan klinik")}
        {area("response", "Yang sudah dan akan dilakukan klinik", "Contoh: akses laptop ditutup dan kata sandi diganti", "Belum ada di catatan kebocoran, jadi ditulis di sini.")}
        {patient ? area("advice", "Yang dapat dilakukan pasien", STAY_ALERT) : (
          <>{line("informed", "Pemberitahuan kepada pemilik data", "Contoh: 6 Januari 2027, lewat WhatsApp dan surat")}{line("processors", "Pemroses data yang terlibat", "Contoh: tidak ada")}</>
        )}
        {area("unknown", "Yang belum diketahui", "Contoh: apakah data sudah dibuka orang lain", "Kosongkan kalau semuanya sudah jelas.")}
        {line("officer", "Petugas pelindungan data", "Nama lengkap")}
        {line("contact", "Yang bisa dihubungi", "Contoh: WhatsApp 0812-3456-7890")}
        {line("place", "Tempat surat dibuat", "Contoh: Bandung")}
        <PrintButton />
      </FormSection>
      <FormGuide title="Sebelum dikirim" items={[
        "Petugas pelindungan data klinik membaca, melengkapi, dan menandatangani surat ini.",
        "Setelah dikirim, simpan buktinya di register kebocoran.",
        "Naskah versi 1, disusun 24 Desember 2026 dari UU 27/2022 Pasal 46 dan PP 33/2026 Pasal 114 sampai 118. Hasil riset penyusun aplikasi, belum diperiksa advokat atau instansi.",
        SAVE_PDF,
      ]} />
      </div>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] justify-items-center min-[700px]:rounded-[var(--radius-group)] min-[700px]:border min-[700px]:border-border min-[700px]:bg-muted/50 min-[700px]:p-6">
      <PrintDocument clinic={clinic} branch={legal === clinic ? "Semua cabang" : legal} address={address} title={patient ? "Pemberitahuan Kebocoran Data Pribadi" : "Pemberitahuan Kegagalan Pelindungan Data Pribadi"} printedBy={by} printedAt={at}
        signatures={[{ role: `${v.place.trim() || "................"}, ${today}. Petugas Pelindungan Data ${clinic}`, name: v.officer.trim() || undefined }]}>
        {patient ? (
          <>
            <p>{`Kepada Bapak/Ibu ${v.name.trim() || "................................"},`}</p>
            <p className="mt-2">{`Pada ${aware} kami mengetahui adanya kejadian yang mengenai data pribadi Anda. Kami mohon maaf.`}</p>
            {part(1, "Data yang terdampak", w("data"))}
            {part(2, "Kapan dan bagaimana terjadi", w("how"))}
            {part(3, "Yang sudah dan akan kami lakukan", w("response"))}
            {part(4, "Yang dapat Anda lakukan", w("advice"))}
            {v.unknown.trim() && part(5, "Yang belum kami ketahui", `${v.unknown.trim()}\nKami memberi kabar lagi bila ada perkembangan.`)}
            <p className="mt-3">{`Pertanyaan dan bantuan: ${w("officer")}, ${w("contact")}.`}</p>
          </>
        ) : (
          <>
            <p>Kepada Yth.</p><p>Kementerian Komunikasi dan Digital</p><p>(atau Lembaga Pelindungan Data Pribadi setelah terbentuk)</p>
            {part(1, "Pengendali data", [legal, legal === clinic ? null : clinic, address ?? GAP].filter(Boolean).join(", "))}
            {part(2, "Waktu kejadian dan waktu diketahui", `${w("happened")}; diketahui ${aware}`)}
            {part(3, "Jenis data dan perkiraan jumlah orang", `${w("data")}; ${w("affected")}`)}
            {part(4, "Bagaimana terjadi", w("how"))}
            {part(5, "Akibat yang mungkin timbul", w("effect"))}
            {part(6, "Penanganan dan pemulihan", w("response"))}
            {part(7, "Pemberitahuan kepada pemilik data", w("informed"))}
            {part(8, "Pemroses data yang terlibat", w("processors"))}
            {part(9, "Narahubung", `${w("officer")}, ${w("contact")}`)}
            <p className="mt-3">{`${v.unknown.trim() ? `Yang belum diketahui: ${v.unknown.trim()} ` : ""}Keterangan yang belum lengkap kami susulkan.`}</p>
          </>
        )}
      </PrintDocument>
      </div>
    </div>
  );
}
