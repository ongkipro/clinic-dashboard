"use client";
// The written notice of a leak (UU 27/2022 Pasal 46(2), PP 33/2026 Pasal 114(3) and (4)): what leaked, when and how, what is done about it, and
// whom to ask. Filled from the entry; the officer completes the words here and prints. Nothing typed on this page is stored.
import { useState } from "react";
import { PrintButton } from "../../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../../components/print/print-document";
import { FormSection } from "../../../../../../components/templates/form-page";
import { Field } from "../../../../../../components/ui/field";
import { FormSelect } from "../../../../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_TEXTAREA } from "../../../../../../components/ui/form-styles";

const TO = { pasien: "Pasien yang datanya terdampak", lembaga: "Lembaga pelindungan data pribadi" } as const;
const GAP = "........................................................................";

export function BreachLetter({ clinic, address, by, at, data, how, contact }: {
  clinic: string; address: string | null; by: string; at: string; data: string; how: string; contact: string;
}) {
  const [v, setV] = useState({ to: "pasien" as keyof typeof TO, data, how, response: "", contact });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const area = (k: "data" | "how" | "response", label: string, placeholder: string, help?: string) => (
    <Field label={label} help={help}>{(c) => <textarea {...c} rows={3} placeholder={placeholder} maxLength={2000} value={v[k]} onChange={set(k)} className={FIELD_TEXTAREA} />}</Field>
  );
  return (
    <>
      <FormSection stacked title="Isi surat" description="Lengkapi, lalu cetak. Tulisan di sini tidak disimpan. Untuk pasien, jangan tulis nama atau data orang lain.">
        <Field label="Kepada">{(c) => <FormSelect {...c} value={v.to} onChange={set("to")}>{Object.entries(TO).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</FormSelect>}</Field>
        {area("data", "Data yang bocor", "Contoh: nama, nomor HP, dan jadwal kunjungan")}
        {area("how", "Kapan dan bagaimana terjadi", "Contoh: 5 Januari 2027, laptop staf hilang")}
        {area("response", "Yang sudah dan akan dilakukan klinik", "Contoh: akses laptop ditutup dan kata sandi diganti", "Belum ada di catatan kebocoran, jadi ditulis di sini.")}
        <Field label="Yang bisa dihubungi">{(c) => <input {...c} placeholder="Contoh: Petugas Pelindungan Data, 081234567890" value={v.contact} maxLength={200} onChange={set("contact")} className={FIELD_INPUT} />}</Field>
        <PrintButton />
      </FormSection>
      <PrintDocument clinic={clinic} branch="Semua cabang" address={address} title="Pemberitahuan Kebocoran Data Pribadi" printedBy={by} printedAt={at} signatures={[{ role: "Petugas Pelindungan Data" }]}>
        <p><strong>Draf. Kata-katanya belum diperiksa penasihat hukum.</strong></p>
        <p className="mt-2">{`Kepada: ${TO[v.to]}`}</p>
        <p className="mt-2">{`${clinic} memberitahukan bahwa telah terjadi kebocoran data pribadi.`}</p>
        <p className="mt-3"><strong>1. Data pribadi yang bocor</strong></p>
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{v.data.trim() || GAP}</p>
        <p className="mt-3"><strong>2. Kapan dan bagaimana terjadi</strong></p>
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{v.how.trim() || GAP}</p>
        <p className="mt-3"><strong>3. Penanganan dan pemulihan oleh klinik</strong></p>
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{v.response.trim() || GAP}</p>
        <p className="mt-3">{`Pertanyaan dapat disampaikan kepada ${v.contact.trim() || GAP}`}</p>
      </PrintDocument>
    </>
  );
}
