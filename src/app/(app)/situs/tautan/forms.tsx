"use client";
// Choose where the button leads; the link and the code follow at once. Nothing is saved.
import { useState } from "react";
import { FormRow, FormSection } from "../../../../components/templates/form-page";
import { CopyText } from "../../../../components/ui/copy-text";
import { Field } from "../../../../components/ui/field";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormSelect } from "../../../../components/ui/form-select";
import { BUTTON_WORD, buttonHtml, ownSiteLink } from "./snippets";

type Option = { value: string; label: string };
export function LinkBuilder({ origin, accent, branches, treatments }: { origin: string; accent: string; branches: Option[]; treatments: Option[] }) {
  const [branch, setBranch] = useState("");
  const [treatment, setTreatment] = useState("");
  const [place, setPlace] = useState("inline");
  const url = ownSiteLink(origin, { branch, treatment }), html = buttonHtml(url, accent, place === "floating");
  const code = "m-0 min-w-0 rounded-md border border-border bg-muted/35 p-3 font-mono text-[0.8125rem] whitespace-pre-wrap [overflow-wrap:anywhere]";
  return (
    <>
      <FormSection title="Tujuan tautan" description="Pilih bila tombol ini untuk satu perawatan atau satu cabang. Pasien tetap bisa menggantinya di halaman booking.">
        <Field label="Perawatan">{(c) => <FormSelect {...c} value={treatment} onValueChange={setTreatment} options={[{ value: "", label: "Pasien yang memilih" }, ...treatments]} />}</Field>
        <Field label="Cabang">{(c) => <FormSelect {...c} value={branch} onValueChange={setBranch} options={[{ value: "", label: "Pasien yang memilih" }, ...branches]} />}</Field>
        <FormRow label="Tautan" help="Untuk menu situs, bio, atau tombol yang sudah ada.">
          <div className="grid min-w-0 gap-2"><p data-link className={code}>{url}</p><CopyText text={url} name="Tautan booking" label="Salin Tautan" size="sm" /></div>
        </FormRow>
      </FormSection>
      <FormSection title="Tombol untuk situs klinik" description="Tempel kode ini di halaman situs lama klinik. Halaman booking terbuka di tab baru.">
        <FormRow label="Letak">
          <FormSegmented aria-label="Letak tombol" value={place} onValueChange={setPlace} options={[{ value: "inline", label: "Di dalam halaman" }, { value: "floating", label: "Mengambang di kanan bawah" }]} />
        </FormRow>
        <FormRow label="Contoh">
          <span data-example className="inline-block rounded-[8px] px-6 py-3.5 text-base leading-tight font-semibold text-white" ref={(el) => { if (el) el.style.background = accent; }}>{BUTTON_WORD}</span>
        </FormRow>
        <FormRow label="Kode HTML" help="Kode ini hanya berisi tautan, tanpa skrip dan tanpa pelacak.">
          <div className="grid min-w-0 gap-2"><pre data-code className={code}>{html}</pre><CopyText text={html} name="Kode tombol" label="Salin Kode" size="sm" /></div>
        </FormRow>
      </FormSection>
    </>
  );
}
