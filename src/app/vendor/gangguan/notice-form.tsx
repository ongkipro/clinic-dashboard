"use client";
// The draft of a notice, with what the clinic will read beside it. The database checks every value again.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormColumns, FormFoot, FormSection } from "../../../components/templates/form-page";
import { Button, buttonVariants } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FIELD_HINT } from "../../../components/ui/form-styles";
import { Notice } from "../../../components/ui/notice";
import { Textarea } from "../../../components/ui/textarea";
import { FormDateTimePicker } from "../../../components/ui/form-time";
import { NoticeLine } from "../../../components/shell/notice-line";
import { KIND_HELP, KIND_LABEL, NOTICE_KINDS, type NoticeKind, OPEN_STATES, PART_LABEL, PARTS } from "../../../modules/vendor/notices/labels";
import type { Notice as NoticeRow } from "../../../modules/vendor/notices/notices";
import { post } from "../_lib/post";
import { NO_NAME } from "../../../modules/vendor/home/labels";

const HREF = "/vendor/gangguan";
export const wib = (v: string) => (v ? `${v.slice(0, 16)}:00+07:00` : null);
/** A native checkbox or radio with its words; the parts of Radix write a style attribute (SEC-21). */
export const CHECK = "flex min-h-[var(--target)] min-w-0 items-center gap-2 text-sm [overflow-wrap:anywhere] [&>input]:m-0 [&>input]:size-4 [&>input]:flex-none [&>input]:accent-primary";
export const GROUP = "m-0 grid min-w-0 gap-1 border-0 p-0";

export function NoticeForm({ clinics, now, owner, chosen, draft, startsAt, endsAt }: {
  clinics: { id: string; name: string | null }[]; now: string; owner: boolean; chosen?: string; draft?: NoticeRow; startsAt?: string; endsAt?: string;
}) {
  const router = useRouter();
  const [key] = useState(() => crypto.randomUUID());
  const [kind, setKind] = useState<NoticeKind>(draft?.kind ?? "incident");
  const [title, setTitle] = useState(draft?.title ?? "");
  const [body, setBody] = useState(draft?.body ?? "");
  const [audience, setAudience] = useState<"all" | "chosen">(draft?.audience ?? "chosen");
  const [picked, setPicked] = useState<string[]>(draft?.clinics.map((c) => c.id) ?? (chosen ? [chosen] : []));
  const [parts, setParts] = useState<string[]>(draft?.parts ?? []);
  const [start, setStart] = useState(startsAt ?? now);
  const [end, setEnd] = useState(endsAt ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const flip = (list: string[], x: string, on: boolean) => (on ? [...list, x] : list.filter((y) => y !== x));
  // platform_notices_entry (0416): these titles are read before anybody signs in.
  const onSignIn = audience === "all" && kind !== "announcement" && (parts.length === 0 || parts.includes("app") || parts.includes("sign_in"));
  const partsTitle = kind === "announcement" ? "Bagian terkait (boleh kosong)" : "Bagian yang terkena (boleh kosong)";
  const back = draft ? `${HREF}/${draft.id}` : HREF;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (audience === "chosen" && picked.length === 0) return setError("Pilih minimal satu klinik.");
    if (!start) return setError("Isi waktu mulai.");
    if (kind !== "incident" && !end) return setError("Isi waktu selesai. Kabar ini hilang sendiri dari aplikasi klinik sesudahnya.");
    if (end && end <= start) return setError("Waktu selesai harus sesudah waktu mulai.");
    setBusy(true);
    setError(undefined);
    const r = await post("notice-save", { id: draft?.id ?? null, key, version: draft?.version ?? 0, kind, title: title.trim(), body: body.trim(), audience, clinics: audience === "all" ? [] : picked, parts, startsAt: wib(start), endsAt: wib(end) });
    if (!r.ok) { setBusy(false); return setError(r.message); }
    router.push(`${HREF}/${String(r.data.id)}?ok=draf`);
    router.refresh();
  }

  return (
    <form method="post" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4" aria-label="Isi kabar" onSubmit={submit}>
      <FormColumns
        side={
          <FormSection id="pratinjau" title="Yang dibaca klinik" description="Tampil di atas setiap halaman aplikasi klinik yang dipilih, untuk semua peran." stacked>
            <NoticeLine open notice={{ id: "pratinjau", kind, title: title.trim() || "Judul", body: body.trim() || "Keterangan untuk klinik.", parts, state: OPEN_STATES[kind][0], starts_at: wib(start), ends_at: wib(end), news: null, news_at: null }} />
          </FormSection>
        }
      >
        <FormSection title="Jenis" stacked>
          <fieldset className={GROUP}>
            <legend className="sr-only">Jenis</legend>
            {NOTICE_KINDS.map((k) => (
              <div key={k} className="grid min-w-0">
                <label className={CHECK}><input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} aria-describedby={`jenis-${k}`} />{KIND_LABEL[k]}</label>
                <p className={`${FIELD_HINT} pl-6`} id={`jenis-${k}`}>{KIND_HELP[k]}</p>
              </div>
            ))}
          </fieldset>
        </FormSection>
        <FormSection title="Isi" stacked>
          <div className="min-w-0">
            <Field id="judul" label="Judul" help={onSignIn && "Judul dan waktunya juga tampil di halaman Masuk, sebelum orang masuk."}>
              {(c) => <FormInput {...c} value={title} onChange={(e) => setTitle(e.target.value)} minLength={3} maxLength={120} required placeholder="Contoh: Pesan WhatsApp terlambat terkirim" />}
            </Field>
          </div>
          <Field id="keterangan" label="Keterangan untuk klinik" help="Dibaca semua staf klinik yang dipilih. Jangan menulis data pasien.">
            {(c) => (
              <Textarea {...c} rows={5} value={body} onChange={(e) => setBody(e.target.value)} minLength={10} maxLength={1000} required
                placeholder="Apa yang terjadi, apa yang masih bisa dipakai, dan apa yang sebaiknya dilakukan klinik." />
            )}
          </Field>
          <Field id="mulai" label="Mulai (WIB)">
            {(c) => <FormDateTimePicker {...c} name="mulai" value={start} onValueChange={setStart} required />}
          </Field>
          <Field id="selesai" label={kind === "incident" ? "Perkiraan selesai (WIB, boleh kosong)" : "Selesai (WIB)"}>
            {(c) => <FormDateTimePicker {...c} name="selesai" value={end} onValueChange={setEnd} />}
          </Field>
        </FormSection>
        <FormSection title={partsTitle} stacked>
          <fieldset className={`${GROUP} grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-x-4`}>
            <legend className="sr-only">{partsTitle}</legend>
            {PARTS.map((p) => <label key={p} className={CHECK}><input type="checkbox" checked={parts.includes(p)} onChange={(e) => setParts(flip(parts, p, e.target.checked))} />{PART_LABEL[p]}</label>)}
          </fieldset>
        </FormSection>
        <FormSection title="Untuk klinik" stacked>
          <fieldset className={GROUP}>
            <legend className="sr-only">Untuk klinik</legend>
            <label className={CHECK}><input type="radio" name="audience" checked={audience === "chosen"} onChange={() => setAudience("chosen")} />Klinik tertentu</label>
            {audience === "chosen" && (clinics.length === 0 ? <p className={FIELD_HINT}>Belum ada klinik.</p> : (
              <div className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-x-6 gap-y-1 pl-6">
                {clinics.map((c) => <label key={c.id} className={CHECK}><input type="checkbox" checked={picked.includes(c.id)} onChange={(e) => setPicked(flip(picked, c.id, e.target.checked))} />{c.name ?? NO_NAME}</label>)}
              </div>
            ))}
            <label className={CHECK}><input type="radio" name="audience" checked={audience === "all"} onChange={() => setAudience("all")} />Semua klinik</label>
            {audience === "all" && !owner && <p className={FIELD_HINT}>Anda bisa menyimpan drafnya. Pemilik Platform yang menerbitkan untuk semua klinik.</p>}
          </fieldset>
        </FormSection>
      </FormColumns>
      {error && <Notice tone="danger">{error}</Notice>}
      <FormFoot>
        <Link prefetch={false} href={back} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Batal</Link>
        <Button type="submit" aria-disabled={busy} aria-busy={busy}>{busy ? "Menyimpan…" : "Simpan Draf"}</Button>
      </FormFoot>
    </form>
  );
}
