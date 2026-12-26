"use client";
// The choices of Tampilan and the site drawn with them before they are saved (/situs/pratinjau in a frame without scripts).
import { cn } from "cn";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useActionState, useDeferredValue, useEffect, useRef, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FIELD_HINT } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { useTrackUnsaved } from "../../../../components/ui/unsaved";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { SiteLookForm } from "../../../../modules/public-site/look";
import type { Mood, SectionId } from "../../../../site-designs/_contract";
import { COLORS, readableAccent } from "../../../../styles/tokens";
import { ConfirmSubmit } from "../../kasir/confirm";
import type { SitusActionState } from "../run";
import { backToDefaultAction, saveLookAction } from "./actions";
import { previewHref } from "./preview";

const MOODS: { value: Mood; label: string; text: string }[] = [
  { value: "tenang", label: "Tenang", text: "Terang dan lapang, sudut halus." },
  { value: "hangat", label: "Hangat", text: "Dasar krem, huruf berkait, bentuk membulat." },
  { value: "tegas", label: "Tegas", text: "Bidang warna penuh, huruf besar, sudut tegas." },
];
const SECTION: Record<SectionId, string> = { perawatan: "Perawatan", dokter: "Dokter", cabang: "Cabang", cara: "Cara buat janji" };
const CHOICE = "flex min-h-[var(--target)] min-w-0 cursor-pointer items-start gap-3 rounded-[var(--radius-field)] border border-border bg-background p-3 text-sm transition-colors hover:bg-tint-select has-[:checked]:border-primary has-[:checked]:bg-tint-select has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring has-[:disabled]:cursor-not-allowed has-[:disabled]:text-muted-foreground";
const GROUP = "m-0 grid min-w-0 gap-2 border-0 p-0";
const LEGEND = "mb-2 p-0 text-sm font-medium text-foreground";

function Color({ hex, set }: { hex: string; set: (v: string) => void }) {
  const valid = /^#[0-9a-f]{6}$/i.test(hex);
  const used = valid ? readableAccent(hex) : null;
  return (
    <fieldset className={GROUP}>
      <legend className={LEGEND}>Warna utama</legend>
      <div className="flex min-w-0 max-w-xs items-center gap-2">
        {/* the picker only fills the field beside it; the field is what is posted */}
        <input type="color" aria-label="Pilih warna utama" value={valid ? hex.toLowerCase() : COLORS.tint.toLowerCase()} onChange={(e) => set(e.target.value.toUpperCase())}
          className="size-9 max-md:size-[44px] pointer-coarse:size-[44px] shrink-0 cursor-pointer rounded-md border border-input bg-background p-1" />
        <FormInput name="accent" lock="hex" aria-label="Kode warna utama" aria-describedby="warna-ket" maxLength={7} value={hex} onChange={(e) => set(e.target.value)} placeholder={COLORS.tint} required />
      </div>
      <div id="warna-ket" role="status" className={FIELD_HINT}>
        {used?.changed ? (
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <span aria-hidden="true" className="size-5 rounded border border-border" style={{ background: hex }} />
            <span aria-hidden="true">→</span>
            <span aria-hidden="true" className="size-5 rounded border border-border" style={{ background: used.accent }} />
            <span className="min-w-0">Warna digelapkan sedikit supaya tulisan mudah dibaca.</span>
          </span>
        ) : "Dipakai untuk tombol, tautan, dan bidang warna. Ambil dari logo klinik."}
      </div>
    </fieldset>
  );
}

function Order({ order, set, steps, setSteps }: { order: SectionId[]; set: (v: SectionId[]) => void; steps: boolean; setSteps: (v: boolean) => void }) {
  const [said, setSaid] = useState("");
  const move = (i: number, by: 1 | -1) => {
    const next = [...order];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    set(next);
    setSaid(`${SECTION[order[i]]} sekarang urutan ${i + by + 1} dari ${order.length}.`);
  };
  return (
    <fieldset className={GROUP}>
      <legend className={LEGEND}>Urutan di Beranda</legend>
      <ol className="m-0 grid min-w-0 list-none divide-y divide-border rounded-[var(--radius-field)] border border-border p-0">
        {order.map((id, i) => (
          <li key={id} className="flex min-w-0 items-center gap-2 py-1 pr-1 pl-3 text-sm">
            <input type="hidden" name="order" value={id} />
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{i + 1}. {SECTION[id]}</span>
            {/* aria-disabled, not disabled: the focus stays on the button that was pressed */}
            <Button type="button" variant="ghost" size="icon" aria-label={`Naikkan ${SECTION[id]}`} aria-disabled={i === 0} onClick={() => i > 0 && move(i, -1)}><ArrowUp aria-hidden="true" /></Button>
            <Button type="button" variant="ghost" size="icon" aria-label={`Turunkan ${SECTION[id]}`} aria-disabled={i === order.length - 1} onClick={() => i < order.length - 1 && move(i, 1)}><ArrowDown aria-hidden="true" /></Button>
          </li>
        ))}
      </ol>
      <span role="status" className="sr-only">{said}</span>
      <label className="flex min-h-[var(--target)] min-w-0 items-center gap-2.5 py-1 text-sm">
        <input type="checkbox" name="steps" checked={steps} onChange={(e) => setSteps(e.target.checked)} className="size-4 shrink-0 accent-primary" />
        Tampilkan cara buat janji
      </label>
      <p className={FIELD_HINT}>Perawatan, Cabang, dan Dokter ditampilkan atau disembunyikan di Identitas.</p>
    </fieldset>
  );
}

const SIZES = { komputer: { width: 1280, height: 860 }, hp: { width: 390, height: 780 } } as const;
type Size = keyof typeof SIZES;

function Preview({ src, left, ready }: { src: string; left: string[]; ready: boolean }) {
  const [size, setSize] = useState<Size>("komputer");
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const seen = new ResizeObserver(() => setRoom(el.clientWidth));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const { width, height } = SIZES[size];
  const scale = room > 0 ? Math.min(1, room / width) : 0;
  return (
    <FormSection title="Pratinjau" stacked description="Belum dilihat pasien sampai disimpan. Tautannya bisa dibuka untuk melihat halaman lain."
      action={<FormSegmented aria-label="Ukuran pratinjau" value={size} onValueChange={(v) => setSize(v as Size)} options={[{ value: "komputer", label: "Komputer" }, { value: "hp", label: "HP" }]} />}>
      <div className="grid min-w-0 gap-3 [grid-column:1/-1]">
        <div ref={box} className="min-w-0 overflow-hidden rounded-[var(--radius-field)] border border-border bg-muted" style={{ height: scale ? Math.round(height * scale) : 360 }}>
          {ready && scale > 0 && (
            <iframe title="Pratinjau situs klinik" src={src} sandbox="allow-same-origin" className="mx-auto block border-0 bg-white" style={{ width, height, zoom: scale }} />
          )}
          {!ready && <p className="m-0 p-4 text-sm text-muted-foreground">Pratinjau muncul setelah ada cabang yang tampil di situs. Atur tanggal tampilnya di Pengaturan, Cabang.</p>}
        </div>
        {left.length > 0 && <p className={FIELD_HINT}>Belum ikut di pratinjau, karena teksnya belum lolos pemeriksaan atau belum ditinjau: {left.join(", ")}.</p>}
      </div>
    </FormSection>
  );
}

export function LookForm({ ctx, look, left, ready, live }: { ctx: RenderedContext; look: SiteLookForm; left: string[]; ready: boolean; live: boolean }) {
  const [state, action] = useActionState<SitusActionState, FormData>(saveLookAction, {});
  const form = useRef<HTMLFormElement>(null);
  useTrackUnsaved("situs-tampilan", form, state);
  const [mood, setMood] = useState(look.mood);
  const [cover, setCover] = useState(look.cover);
  const [hex, setHex] = useState(look.accent ?? COLORS.tint);
  const [order, setOrder] = useState(look.order);
  const [steps, setSteps] = useState(look.steps);
  const [lastHex, setLastHex] = useState(hex); // the frame waits for a whole colour code
  if (hex !== lastHex && /^#[0-9a-f]{6}$/i.test(hex)) setLastHex(hex);
  const src = useDeferredValue(previewHref("/", { mood, cover, order, steps, accent: lastHex }));
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t4/page:grid-cols-[minmax(18rem,2fr)_minmax(0,3fr)]">
      <form ref={form} action={action} onReset={(e) => e.preventDefault()} aria-label="Tampilan situs" className="grid min-w-0">
        <ContextFields ctx={ctx} />
        <input type="hidden" name="rev" value={look.rev} />
        <FormSection title="Tampilan" stacked description={live ? "Setelah disimpan, langsung tampil di situs." : "Dipakai begitu situs diterbitkan."}
          foot={<div className="grid min-w-0 gap-3"><FormNotice answer={state} /><FormFoot><SubmitButton>Simpan Tampilan</SubmitButton></FormFoot></div>}>
          <div className="grid min-w-0 gap-6 [grid-column:1/-1]">
            <fieldset className={GROUP}>
              <legend className={LEGEND}>Suasana</legend>
              {MOODS.map((m) => (
                <label key={m.value} className={CHOICE}>
                  <input type="radio" name="mood" value={m.value} checked={mood === m.value} onChange={() => setMood(m.value)} className="mt-0.5 size-4 shrink-0 accent-primary" />
                  <span className="grid min-w-0 gap-0.5"><span className="font-medium">{m.label}</span><span className="text-xs text-muted-foreground">{m.text}</span></span>
                </label>
              ))}
            </fieldset>
            <Color hex={hex} set={setHex} />
            <fieldset className={GROUP}>
              <legend className={LEGEND}>Gambar pembuka</legend>
              <label className={CHOICE}>
                <input type="radio" name="cover" value="foto" checked={cover === "foto"} onChange={() => setCover("foto")} className="mt-0.5 size-4 shrink-0 accent-primary" />
                <span className="grid min-w-0 gap-0.5"><span className="font-medium">Foto klinik</span>
                  <span className="text-xs text-muted-foreground">{look.heroPhoto ? "Foto Utama dari Identitas." : "Belum ada fotonya. Sampai diunggah di Identitas, situs memakai gambar ruangan."}</span></span>
              </label>
              <label className={CHOICE}>
                <input type="radio" name="cover" value="gambar" checked={cover === "gambar"} onChange={() => setCover("gambar")} className="mt-0.5 size-4 shrink-0 accent-primary" />
                <span className="grid min-w-0 gap-0.5"><span className="font-medium">Gambar ruangan</span><span className="text-xs text-muted-foreground">Ilustrasi dalam warna klinik.</span></span>
              </label>
            </fieldset>
            <Order order={order} set={setOrder} steps={steps} setSteps={setSteps} />
            <fieldset className={GROUP}>
              <legend className={LEGEND}>Nomor izin klinik</legend>
              <label className={cn("flex min-h-[var(--target)] min-w-0 items-center gap-2.5 py-1 text-sm", !look.licences && "text-muted-foreground")}>
                <input type="checkbox" name="licence" defaultChecked={look.licence} className="size-4 shrink-0 accent-primary" />
                Tampilkan di halaman cabang
              </label>
              {!look.licences && <p className={FIELD_HINT}>Belum ada nomor izin yang tercatat. Isi di Pengaturan, Cabang.</p>}
            </fieldset>
          </div>
        </FormSection>
      </form>
      <div className="min-w-0 @t4/page:sticky @t4/page:top-20"><Preview src={src} left={left} ready={ready} /></div>
    </div>
  );
}

export function BackToDefault({ ctx }: { ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<SitusActionState, FormData>(backToDefaultAction, {});
  return (
    <form action={action} className="grid min-w-0 justify-items-start gap-3">
      <ContextFields ctx={ctx} />
      <ConfirmSubmit label="Kembali ke Tampilan Standar" variant="outline" pending={pending} ask="Kembali ke tampilan standar? Pasien langsung melihatnya. Untuk memakai desain khusus lagi, hubungi KlinikMu." />
      <FormNotice answer={state} />
    </form>
  );
}
