"use client";
// Konsol Vendor › Templat Global save & activate form (UX-54 vendor scope; T-129 + HYG-024).
// Platform owner only; posts JSON to /vendor/api/console/template-save with 10-minute step-up & refusal states.
// The text starts from the active version of the chosen kind (or the built-in text): changing one sentence never needs the whole text
// from elsewhere. Activation is opt-in and says its reach before saving.
import { useRouter } from "next/navigation";
import { useState } from "react";
import { NativeSelect } from "../../../components/ui/native-select";
import { post } from "../_lib/post";
import s from "../_lib/console.module.css";

const KINDS = [
  { value: "kebijakan-privasi", label: "Kebijakan Privasi" },
  { value: "syarat-ketentuan", label: "Syarat & Ketentuan" },
  { value: "kebijakan-pembatalan", label: "Kebijakan Pembatalan" },
] as const;
// The button names the data; the text gets the code the public site fills in.
const TOKENS = [
  { label: "Nama klinik", token: "{{klinik.nama}}" },
  { label: "Alamat", token: "{{klinik.alamat}}" },
  { label: "Kontak", token: "{{klinik.kontak}}" },
  { label: "Email", token: "{{klinik.email}}" },
  { label: "Masa simpan kontak", token: "{{klinik.masa_kontak}}" },
  { label: "Nama vendor", token: "{{vendor.nama}}" },
] as const;

export type TemplateStart = Record<string, { version: number | null; body: string }>;

export function TemplateSaveForm({ current = {} }: { current?: TemplateStart }) {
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
      setNotice(`Templat ${ver} berhasil disimpan${res.data.isActive ? " dan diaktifkan" : ""}.`);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form method="post" className={s.form} onSubmit={onSubmit} aria-label="Simpan versi templat legal global">
      <div className={s.field}>
        <label className={s.label} htmlFor="tpl-kind">Jenis dokumen</label>
        <NativeSelect
          id="tpl-kind"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          wrapperClassName="max-w-xs"
        >
          {KINDS.map((k) => (
            <option key={k.value} value={k.value}>{k.label}</option>
          ))}
        </NativeSelect>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="tpl-body">Isi templat (teks polos)</label>
        {start && (
          <p className={s.help} id="tpl-start">
            {start.version ? `Isi awal dari versi aktif, v${start.version}.` : "Isi awal dari templat bawaan, yang dipakai situs publik sampai ada versi yang diaktifkan."}
          </p>
        )}
        <textarea
          id="tpl-body"
          className={`${s.input} max-[699px]:h-[calc(14lh+14px)]`}
          rows={20}
          required
          minLength={20}
          maxLength={50000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Tulis isi kebijakan…"
          aria-describedby="tpl-start tpl-tokens"
        />
        <p className={`${s.help} pt-2`} id="tpl-tokens">Sisipkan data ke dalam teks. Kode HTML tidak bisa dipakai.</p>
        <div className={`${s.actions} pt-2`} role="group" aria-label="Sisipkan data">
          {TOKENS.map((t) => (
            <button key={t.token} type="button" className={s.plain} onClick={() => insert(t.token)}>
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <label className={s.check}>
        <input type="checkbox" checked={activate} onChange={(e) => setActivate(e.target.checked)} aria-describedby="tpl-reach" />
        <span>Aktifkan versi ini untuk situs publik</span>
      </label>
      <p className={s.help} id="tpl-reach">
        Versi aktif dipakai oleh situs publik semua klinik saat klinik itu menerbitkan situsnya berikutnya.
      </p>
      {error ? <p className={s.alert} role="alert">{error}</p> : null}
      {notice ? <p className={s.notice} role="status">{notice}</p> : null}
      <div className={s.actions}>
        <button type="submit" className={s.primary} aria-disabled={busy}>
          {busy ? "Menyimpan…" : "Simpan Versi Templat"}
        </button>
        <p className={s.help}>Perlu verifikasi dua langkah dalam 10 menit terakhir.</p>
      </div>
    </form>
  );
}
