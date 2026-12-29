"use client";
// Konsol Pengelola › Dokumen Klinik save & activate form (UX-54 vendor scope; T-129 + HYG-024).
// Platform owner only; posts JSON to /vendor/api/console/template-save with 10-minute step-up & refusal states.
// The text starts from the active version of the chosen kind (or the built-in text): changing one sentence never needs the whole text
// from elsewhere. Activation is opt-in and says its reach before saving.
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormFoot, FormSection } from "../../../components/templates/form-page";
import { Button } from "../../../components/ui/button";
import { FIELD_HINT, FIELD_LABEL, NOTICE_REFUSED } from "../../../components/ui/form-styles";
import { NativeSelect } from "../../../components/ui/native-select";
import { Notice } from "../../../components/ui/notice";
import { Textarea } from "../../../components/ui/textarea";
import { post } from "../_lib/post";
import { DOC_TEXT, previewOf, type Sample } from "./preview";

const KINDS = [
  { value: "kebijakan-privasi", label: "Kebijakan Privasi" },
  { value: "syarat-ketentuan", label: "Syarat & Ketentuan" },
  { value: "kebijakan-pembatalan", label: "Kebijakan Pembatalan" },
  { value: "perjanjian-pengolahan-data", label: "Perjanjian Pengolahan Data" },
] as const;
// The button names the data; the text gets the code the public site fills in.
const TOKENS = [
  { label: "Nama klinik", token: "{{klinik.nama}}" },
  { label: "Alamat", token: "{{klinik.alamat}}" },
  { label: "Kontak", token: "{{klinik.kontak}}" },
  { label: "Email", token: "{{klinik.email}}" },
  { label: "Masa simpan kontak", token: "{{klinik.masa_kontak}}" },
  { label: "Nama KlinikMu", token: "{{vendor.nama}}" },
] as const;

const FIELD = "grid min-w-0 content-start gap-2";
const TALL = "h-[calc(20*1.25rem+1rem+2px)]"; // 20 lines of the field; the preview beside it is as tall
const AGREEMENT = "perjanjian-pengolahan-data";

/** The saved text as a file, byte for byte: its digital fingerprint is what Profil Perusahaan records as evidence (0614). */
export function DownloadText({ name, body }: { name: string; body: string }) {
  function save() {
    const url = URL.createObjectURL(new Blob([body], { type: "text/plain;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <Button type="button" variant="outline" size="sm" onClick={save}>Unduh Naskah</Button>;
}

export type TemplateStart = Record<string, { version: number | null; body: string }>;

export function TemplateSaveForm({ current = {}, sample = {} }: { current?: TemplateStart; sample?: Sample }) {
  const router = useRouter();
  const [kind, setKind] = useState<string>(KINDS[0].value);
  // What was typed, per kind: changing the kind loses nothing, and a saved text gives way to the text in use, as the line above says.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const body = drafts[kind] ?? current[kind]?.body ?? "";
  const setBody = (text: string) => setDrafts((d) => ({ ...d, [kind]: text }));
  const [activate, setActivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const start = current[kind];
  const agreement = kind === AGREEMENT;
  const tokens = agreement ? TOKENS.filter((t) => t.token !== "{{klinik.email}}" && t.token !== "{{klinik.masa_kontak}}") : TOKENS; // the clinic's page fills in these four
  const preview = previewOf(body, sample);

  // Insert a token at the caret (event time only, so no ref is needed).
  function insert(token: string) {
    const el = document.getElementById("tpl-body") as HTMLTextAreaElement | null;
    const at = el ? el.selectionStart : body.length;
    const end = el ? el.selectionEnd : body.length;
    setBody(body.slice(0, at) + token + body.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await post("template-save", { kind, body, activate });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== kind)));
      setActivate(false); // each version asks again
      const ver = typeof res.data.version === "number" ? `v${res.data.version}` : "versi baru";
      setNotice(`Dokumen ${ver} disimpan${res.data.isActive ? " dan diaktifkan" : ""}.`);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form method="post" className="min-w-0" onSubmit={onSubmit} aria-label="Simpan versi dokumen">
      <FormSection
        title="Simpan versi dokumen"
        stacked
        foot={(
          <FormFoot>
            <Button type="submit" aria-disabled={busy} aria-busy={busy}>{busy ? "Menyimpan…" : "Simpan Versi"}</Button>
          </FormFoot>
        )}
      >
        <div className={FIELD}>
          <label className={FIELD_LABEL} htmlFor="tpl-kind">Jenis dokumen</label>
          <NativeSelect id="tpl-kind" value={kind} onChange={(e) => setKind(e.target.value)} wrapperClassName="max-w-xs">
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>{k.label}</option>
            ))}
          </NativeSelect>
        </div>
        <div className="@container min-w-0">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @min-[56rem]:grid-cols-2 @min-[56rem]:gap-6">
            <div className={FIELD}>
              <label className={FIELD_LABEL} htmlFor="tpl-body">Isi dokumen (teks polos)</label>
              {start && (
                <p className={FIELD_HINT} id="tpl-start">
                  {start.version ? `Isi awal dari versi aktif, v${start.version}.` : agreement ? "Belum ada naskahnya. Tulis atau tempel naskah KlinikMu di sini." : "Isi awal dari teks bawaan, yang sekarang dipakai situs klinik."}
                </p>
              )}
              <Textarea
                id="tpl-body"
                className={`field-sizing-fixed ${TALL} max-[699px]:h-[calc(14*1.25rem+1rem+2px)]`}
                rows={20}
                required
                minLength={20}
                maxLength={50000}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder={agreement ? "Tulis isi perjanjian…" : "Tulis isi kebijakan…"}
                aria-describedby="tpl-start tpl-tokens"
              />
              <p className={FIELD_HINT} id="tpl-tokens">Sisipkan data ke dalam teks. Kode HTML tidak bisa dipakai.</p>
              <div className="flex min-w-0 flex-wrap items-center gap-2" role="group" aria-label="Sisipkan data">
                {tokens.map((t) => (
                  <Button key={t.token} type="button" variant="outline" size="sm" onClick={() => insert(t.token)}>
                    {t.label}
                  </Button>
                ))}
              </div>
            </div>
            <section className={FIELD} aria-labelledby="tpl-preview">
              <h3 className={`${FIELD_LABEL} m-0`} id="tpl-preview">Pratinjau</h3>
              <p className={FIELD_HINT}>{agreement ? "Begini naskah dibaca klinik, dengan data klinik contoh." : "Begini teks tampil di situs, dengan data klinik contoh."}</p>
              {preview.wrong.length > 0 && (
                // Not a Notice: it changes with every key, so it is not announced as a refusal.
                <ul className={`${NOTICE_REFUSED} list-none flex-col gap-1`} aria-label="Yang perlu diperbaiki">{preview.wrong.map((w) => <li key={w} className="[overflow-wrap:anywhere]">{w}</li>)}</ul>
              )}
              <pre className={`${DOC_TEXT} ${TALL} font-sans`} tabIndex={0} aria-labelledby="tpl-preview">{preview.text || "Belum ada teks."}</pre>
            </section>
          </div>
        </div>
        <div className="min-w-0">
          <label className="flex min-h-[var(--target)] cursor-pointer items-center gap-2 text-sm text-foreground">
            <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={activate} onChange={(e) => setActivate(e.target.checked)} aria-describedby="tpl-reach" />
            <span>{agreement ? "Pakai versi ini sebagai naskah untuk klinik" : "Aktifkan versi ini untuk situs publik"}</span>
          </label>
          <p className={`${FIELD_HINT} pl-6`} id="tpl-reach">
            {agreement
              ? "Klinik bisa mengunduhnya setelah berkas naskah ini diajukan dan disetujui sebagai bukti di Profil Perusahaan. Mengganti naskah perlu persetujuan baru."
              : "Situs yang sudah terbit tetap memakai teks lamanya sampai klinik itu menerbitkan situsnya lagi."}
          </p>
        </div>
        {error && <Notice tone="danger">{error}</Notice>}
        {notice && <Notice tone="success">{notice}</Notice>}
      </FormSection>
    </form>
  );
}
