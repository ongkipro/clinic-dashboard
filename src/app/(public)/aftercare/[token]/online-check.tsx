"use client";
// The form of Cek Kondisi Online (VF-4): signs of danger first, because they are phoned and not waited for; then what she sees, since when, and one to four
// photos, made smaller and freed of place and device in the browser. A press whose outcome is not known keeps its key.
import { Camera, Phone, TriangleAlert, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { Button } from "../../../../components/ui/button";
import { FormInput } from "../../../../components/ui/form-input";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { Textarea } from "../../../../components/ui/textarea";
import { FEEL, RED } from "../../../../modules/clinical/online/words";
import { extension, preparePhoto } from "../../../(app)/pemeriksaan/_media/encode";
import type { PageAnswer } from "./labels";
import { button, label, Say } from "./otp-flow";

const tick = "flex min-h-[var(--target)] min-w-0 items-start gap-3 rounded-[var(--radius-field)] border border-[var(--control-border)] bg-[var(--surface)] px-3 py-2.5 has-checked:border-[var(--tint)]";
const box = "mt-0.5 size-5 shrink-0 accent-[var(--tint)]";
type Photo = { blob: Blob; url: string };

/** What to do at a sign of danger; the number is the clinic's own. */
export function PhoneNow({ phone, sent }: { phone: string | null; sent?: boolean }) {
  return (
    <div role="alert" className="grid gap-3 rounded-[var(--radius-field)] bg-[var(--danger-soft)] p-3 text-[var(--danger)]">
      <p className="m-0 flex items-start gap-2 font-semibold"><TriangleAlert aria-hidden className="mt-1 size-4 shrink-0" />{sent ? "Terkirim. Telepon klinik sekarang, jangan menunggu balasan." : "Ini tanda bahaya. Telepon klinik sekarang, jangan menunggu balasan."}</p>
      {phone && <a href={`tel:${phone.replace(/[^+\d]/g, "")}`} className="inline-flex min-h-[var(--target)] items-center justify-center gap-2 rounded-[var(--radius-field)] bg-[var(--danger)] px-4 font-semibold text-white no-underline"><Phone aria-hidden className="size-4" />Telepon Klinik</a>}
      <p className="m-0 text-[0.94rem]">Klinik tidak mengangkat, atau sesak dan penglihatan terganggu? Pergi ke IGD terdekat.</p>
    </div>
  );
}

export function OnlineCheckForm({ token, phone, hours }: { token: string; phone: string | null; hours: number }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [reading, read] = useTransition();
  const [said, setSaid] = useState<{ error?: string; message?: string }>({});
  const [red, setRed] = useState<string[]>([]);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [feel, setFeel] = useState("");
  const [done, setDone] = useState(false);
  const key = useRef<string>(undefined);
  const add = (files: FileList | null) => {
    const all = [...(files ?? [])], list = all.slice(0, 4 - photos.length);
    if (list.length) read(async () => {
      setSaid(all.length > list.length ? { error: "Paling banyak 4 foto. Yang lebih tidak ikut." } : {}); // the refusal "add a photo" is over
      const made: Photo[] = [];
      for (const f of list) {
        const p = await preparePhoto(f).catch(() => null);
        if (!p) { setSaid({ error: "Foto itu tidak utuh atau tidak bisa dibaca. Ambil lagi, atau pilih foto lain." }); continue; }
        // a data: address, because the rules of the public host allow no blob: picture
        const url = await new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => ok(""); r.readAsDataURL(p.full); });
        made.push({ blob: p.full, url });
      }
      setPhotos((x) => [...x, ...made].slice(0, 4));
    });
  };
  if (done) return <PhoneNow phone={phone} sent />;
  return (
    <form method="post" className="grid gap-5" onSubmit={(e) => {
      e.preventDefault();
      if (busy || reading) return;
      if (red.length === 0 && photos.length === 0) { setSaid({ error: "Lampirkan 1 sampai 4 foto wajah." }); return; }
      const f = new FormData(e.currentTarget);
      key.current ??= crypto.randomUUID();
      f.set("token", token);
      f.set("key", key.current);
      photos.forEach((p, i) => f.append("foto", p.blob, `foto-${i + 1}.${extension(p.blob)}`));
      start(async () => {
        const r = await fetch("/api/v1/public/aftercare/cek", { method: "POST", body: f }).then((x) => x.json() as Promise<PageAnswer & { red?: boolean }>).catch(() => null)
          ?? { ok: false, unsure: true, error: "Koneksi terputus. Coba lagi. Bila mendesak, telepon klinik." };
        if (!r.unsure) key.current = undefined;
        setSaid(r.ok ? {} : { error: r.error });
        if (r.ok && r.red) setDone(true);
        if (r.ok || r.again) router.refresh();
      });
    }}>
      <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
        <legend className={`mb-2 p-0 ${label}`}>Ada salah satu dari ini? Centang bila ada.</legend>
        {Object.entries(RED).map(([k, text]) => (
          <label key={k} className={tick}><input type="checkbox" name="tanda" value={k} checked={red.includes(k)} onChange={(e) => setRed((x) => e.target.checked ? [...x, k] : x.filter((y) => y !== k))} className={box} /><span className="min-w-0">{text}</span></label>
        ))}
      </fieldset>
      {red.length > 0 && <PhoneNow phone={phone} />}
      <div className="grid gap-2">
        <label htmlFor="cek-keluhan" className={label}>Apa yang Anda lihat atau rasakan?</label>
        <Textarea id="cek-keluhan" name="keluhan" required minLength={3} maxLength={1000} placeholder="Contoh: pipi kanan merah dan mengelupas" className="min-h-24 text-[1rem] leading-normal" />
      </div>
      <div className="grid gap-2">
        <label htmlFor="cek-sejak" className={label}>Sejak kapan?</label>
        <FormInput id="cek-sejak" name="sejak" required maxLength={100} placeholder="Contoh: 2 hari yang lalu" className="min-h-[var(--target)] text-[1rem]" />
      </div>
      <div role="group" aria-labelledby="cek-rasa" className="grid gap-2">
        <p id="cek-rasa" className={`m-0 ${label}`}>Dibanding kemarin</p>
        <FormSegmented aria-labelledby="cek-rasa" name="rasa" required allowEmpty value={feel} onValueChange={setFeel} options={Object.entries(FEEL).map(([value, l]) => ({ value, label: l }))} />
      </div>
      <div className="grid gap-2">
        <label htmlFor="cek-produk" className={label}>Produk yang sedang dipakai (boleh kosong)</label>
        <Textarea id="cek-produk" name="produk" maxLength={500} className="min-h-16 text-[1rem] leading-normal" />
      </div>
      <div role="group" aria-labelledby="cek-foto" className="grid gap-2">
        <p id="cek-foto" className={`m-0 ${label}`}>{red.length > 0 ? "Foto wajah (boleh kosong)" : "Foto wajah, 1 sampai 4"}</p>
        <p className="m-0 text-[0.94rem] text-[var(--label-2)]">Tanpa riasan, di dekat jendela, tanpa filter. Satu dari depan, satu dari dekat.</p>
        {photos.length > 0 && (
          <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2 p-0">
            {photos.map((p, i) => (
              <li key={p.url} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element -- a picture of this browser only */}
                <img src={p.url} alt={`Foto ${i + 1}`} className="aspect-square w-full rounded-[var(--radius-field)] object-cover" />
                <button type="button" aria-label={`Hapus foto ${i + 1}`} onClick={() => setPhotos((x) => x.filter((y) => y !== p))} className="absolute right-1 top-1 inline-flex size-11 items-center justify-center rounded-full border border-[var(--control-border)] bg-[var(--surface)] text-[var(--label)]"><X aria-hidden className="size-4" /></button>
              </li>
            ))}
          </ul>
        )}
        {photos.length < 4 && (
          <label className="inline-flex min-h-[var(--target)] cursor-pointer items-center justify-center gap-2 rounded-[var(--radius-field)] border border-[var(--control-border)] bg-[var(--surface)] px-4 font-semibold focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--tint)]">
            <Camera aria-hidden className="size-4" />{reading ? "Menyiapkan foto…" : photos.length ? "Tambah Foto" : "Ambil atau Pilih Foto"}
            <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
          </label>
        )}
      </div>
      <label className={tick}><input type="checkbox" name="setuju" value="ya" required className={box} /><span className="min-w-0">Saya setuju jawaban dan foto ini dibaca dokter klinik dan disimpan di rekam medis saya.</span></label>
      <Say {...said} />
      <Button type="submit" className={button} aria-disabled={busy || reading}>{busy ? "Mengirim…" : "Kirim ke Dokter"}</Button>
      {red.length === 0 && <p className="m-0 text-[0.94rem] text-[var(--label-2)]">Dokter menjawab di halaman ini paling lama {hours} jam. Ini tidak menggantikan pemeriksaan langsung.</p>}
    </form>
  );
}
