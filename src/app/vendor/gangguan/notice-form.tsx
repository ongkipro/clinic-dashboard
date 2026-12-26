"use client";
// The draft of a notice, with what the clinic will read beside it. The database checks every value again.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormDateTimePicker } from "../../../components/ui/form-time";
import { NoticeLine } from "../../../components/shell/notice-line";
import { KIND_HELP, KIND_LABEL, NOTICE_KINDS, type NoticeKind, OPEN_STATES, PART_LABEL, PARTS } from "../../../modules/vendor/notices/labels";
import type { Notice } from "../../../modules/vendor/notices/notices";
import { post } from "../_lib/post";
import s from "../_lib/console.module.css";

const HREF = "/vendor/gangguan";
export const wib = (v: string) => (v ? `${v.slice(0, 16)}:00+07:00` : null);
const NO_NAME = "Belum ada nama badan usaha";

export function NoticeForm({ clinics, now, owner, chosen, draft, startsAt, endsAt }: {
  clinics: { id: string; name: string | null }[]; now: string; owner: boolean; chosen?: string; draft?: Notice; startsAt?: string; endsAt?: string;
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
    <div className={s.columns}>
      <form method="post" className={s.form} aria-label="Isi kabar" onSubmit={submit}>
        <fieldset className={s.fieldset}>
          <legend className={s.label}>Jenis</legend>
          {NOTICE_KINDS.map((k) => (
            <div key={k} className={s.field}>
              <label className={s.check}><input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} aria-describedby={`jenis-${k}`} />{KIND_LABEL[k]}</label>
              <p className={s.help} id={`jenis-${k}`}>{KIND_HELP[k]}</p>
            </div>
          ))}
        </fieldset>
        <div className={s.field}>
          <label className={s.label} htmlFor="judul">Judul</label>
          <input id="judul" className={s.input} value={title} onChange={(e) => setTitle(e.target.value)} minLength={3} maxLength={120} required placeholder="Contoh: Pesan WhatsApp terlambat terkirim" aria-describedby={onSignIn ? "judul-bantu" : undefined} />
          {onSignIn && <p className={s.help} id="judul-bantu">Judul dan waktunya juga tampil di halaman Masuk, sebelum orang masuk.</p>}
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor="keterangan">Keterangan untuk klinik</label>
          <textarea id="keterangan" className={s.input} rows={5} value={body} onChange={(e) => setBody(e.target.value)} minLength={10} maxLength={1000} required aria-describedby="keterangan-bantu"
            placeholder="Apa yang terjadi, apa yang masih bisa dipakai, dan apa yang sebaiknya dilakukan klinik." />
          <p className={s.help} id="keterangan-bantu">Dibaca semua staf klinik yang dipilih. Jangan menulis data pasien.</p>
        </div>
        <div className={s.row2}>
          <div className={s.field}>
            <label className={s.label} htmlFor="mulai">Mulai (WIB)</label>
            <FormDateTimePicker id="mulai" name="mulai" value={start} onValueChange={setStart} required />
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor="selesai">{kind === "incident" ? "Perkiraan selesai (WIB, boleh kosong)" : "Selesai (WIB)"}</label>
            <FormDateTimePicker id="selesai" name="selesai" value={end} onValueChange={setEnd} />
          </div>
        </div>
        <fieldset className={s.fieldset}>
          <legend className={s.label}>{kind === "announcement" ? "Bagian terkait (boleh kosong)" : "Bagian yang terkena (boleh kosong)"}</legend>
          <div className={s.checkGrid}>
            {PARTS.map((p) => <label key={p} className={s.check}><input type="checkbox" checked={parts.includes(p)} onChange={(e) => setParts(flip(parts, p, e.target.checked))} />{PART_LABEL[p]}</label>)}
          </div>
        </fieldset>
        <fieldset className={s.fieldset}>
          <legend className={s.label}>Untuk klinik</legend>
          <label className={s.check}><input type="radio" name="audience" checked={audience === "chosen"} onChange={() => setAudience("chosen")} />Klinik tertentu</label>
          {audience === "chosen" && (clinics.length === 0 ? <p className={s.help}>Belum ada klinik.</p> : (
            <div className="grid min-w-0 gap-x-6 gap-y-1 pl-7 sm:grid-cols-2">
              {clinics.map((c) => <label key={c.id} className={s.check}><input type="checkbox" checked={picked.includes(c.id)} onChange={(e) => setPicked(flip(picked, c.id, e.target.checked))} />{c.name ?? NO_NAME}</label>)}
            </div>
          ))}
          <label className={s.check}><input type="radio" name="audience" checked={audience === "all"} onChange={() => setAudience("all")} />Semua klinik</label>
          {audience === "all" && !owner && <p className={s.help}>Anda bisa menyimpan drafnya. Pemilik Platform yang menerbitkan untuk semua klinik.</p>}
        </fieldset>
        {error && <p className={s.alert} role="alert">{error}</p>}
        <div className={s.actions}>
          <Link prefetch={false} href={back} className={s.plain}>Batal</Link>
          <button type="submit" className={s.primary} aria-disabled={busy} aria-busy={busy}>{busy ? "Menyimpan…" : "Simpan Draf"}</button>
        </div>
      </form>
      <div className={s.side}>
        <section className={s.section} aria-labelledby="pratinjau">
          <h2 id="pratinjau" className={s.sectionTitle}>Yang dibaca klinik</h2>
          <NoticeLine open notice={{ id: "pratinjau", kind, title: title.trim() || "Judul", body: body.trim() || "Keterangan untuk klinik.", parts, state: OPEN_STATES[kind][0], starts_at: wib(start), ends_at: wib(end), news: null, news_at: null }} />
          <p className={s.help}>Tampil di atas setiap halaman aplikasi klinik yang dipilih, untuk semua peran.</p>
        </section>
      </div>
    </div>
  );
}
