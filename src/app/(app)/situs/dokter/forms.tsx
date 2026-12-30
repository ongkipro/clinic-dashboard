"use client";
// Persetujuan Dokter forms (PR-66, DEC-130). Submitting through a transition keeps what was typed after a refusal (React resets a form
// whose `action` answers). The photo is re-encoded in the browser (no camera or location data) at the small size the site shows.
import Link from "next/link";
import { startTransition, useActionState, useEffect, useId, useRef, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { FileInput } from "../../../../components/ui/file-input";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FIELD_HINT, FIELD_INPUT, FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { useTrackUnsaved } from "../../../../components/ui/unsaved";
import { Key } from "../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { DoctorConsentRecord } from "../../../../modules/public-site";
import { ConfirmSubmit } from "../../kasir/confirm";
import { extension } from "../../pemeriksaan/_media/encode";
import { selectedPhoto } from "../selected-photo";
import { type DoctorConsentState, saveDoctorConsentAction, withdrawDoctorConsentAction } from "./actions";

const check = "flex min-h-[var(--target)] min-w-0 items-center gap-2.5 py-1.5 text-sm";
const box = "size-4 shrink-0 accent-[var(--tint)]";

function Refusal({ s }: { s: DoctorConsentState }) {
  return (
    <FormNotice answer={s}>
      {s.violations && <ul className="m-0 list-disc pl-5 font-normal">{s.violations.map((v, i) => <li key={i}>{v}</li>)}</ul>}
    </FormNotice>
  );
}

function PhotoField({ onReady }: { onReady: (b: Blob | null) => void }) {
  const id = useId();
  const [url, setUrl] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  async function choose(input: HTMLInputElement) {
    const file = input.files?.[0];
    onReady(null);
    setUrl(null);
    setNote(null);
    if (!file) return;
    try {
      const photo = await selectedPhoto(input, file);
      if (!photo) return;
      onReady(photo.thumb);
      setUrl(URL.createObjectURL(photo.thumb));
    } catch {
      setNote("Gambar ini tidak utuh atau tidak bisa dibaca. Pilih gambar lain.");
    }
  }
  return (
    <div className="grid min-w-0 gap-2">
      <label htmlFor={id} className="text-sm font-medium">Foto dokter</label>
      <FileInput id={id} name="pick" accept="image/jpeg,image/png,image/webp" onChange={(e) => void choose(e.currentTarget)} />
      {note && <p role="alert" className="m-0 text-sm text-destructive">{note}</p>}
      {/* eslint-disable-next-line @next/next/no-img-element -- a local preview (blob:) of the prepared photo */}
      {url && <img src={url} alt="Pratinjau foto dokter" className="size-24 rounded-full object-cover" />}
    </div>
  );
}

export function DoctorConsentForm({ ctx, staffId, name, slug, own, current, intro }: {
  ctx: RenderedContext; staffId: string; name: string; slug: string; own: boolean; current: DoctorConsentRecord | null; intro?: string;
}) {
  const [s, act, pending] = useActionState<DoctorConsentState, FormData>(saveDoctorConsentAction, {});
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [showPhoto, setShowPhoto] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useTrackUnsaved("situs-dokter", form, s);
  return (
    <form ref={form} method="post" aria-label="Persetujuan tampil di situs" className="grid min-w-0"
      onSubmit={(e) => {
        e.preventDefault();
        if (pending) return;
        const f = new FormData(e.currentTarget);
        f.delete("pick");
        if (showPhoto && photo) f.set("photo", photo, `dokter.${extension(photo)}`);
        startTransition(() => act(f));
      }}>
      <ContextFields ctx={ctx} />
      <Key key={s.n ?? 0} />
      <input type="hidden" name="staffId" value={staffId} />
      <input type="hidden" name="replaces" value={current?.id ?? ""} />
      <FormSection title={current ? "Perbarui persetujuan" : "Catat persetujuan"} description={intro}
        foot={(
          <div className="grid min-w-0 gap-3">
            <Refusal s={s} />
            <FormFoot>
              <Button variant="ghost" asChild><Link href={own ? "/saya/keamanan" : "/situs/dokter"}>Batal</Link></Button>
              <Button type="submit" aria-disabled={pending}>{pending ? "Menyimpan…" : current ? "Perbarui Persetujuan" : "Simpan Persetujuan"}</Button>
            </FormFoot>
          </div>
        )}>
        <Field label="Nama di situs">
          {(c) => <input {...c} name="displayName" required minLength={2} maxLength={120} defaultValue={current?.displayName ?? name} placeholder="Contoh: dr. Nadia Santoso" className={FIELD_INPUT} autoComplete="off" />}
        </Field>
        <Field label="Alamat halaman" help="Bagian akhir alamat halaman dokter. Huruf kecil, angka, dan tanda hubung.">
          {(c) => <FormInput {...c} name="publicSlug" lock="slug" required minLength={2} maxLength={60} defaultValue={current?.publicSlug ?? slug} placeholder="Contoh: dr-nadia-santoso" autoComplete="off" />}
        </Field>
        <Field label="Jadwal praktik" optional>
          {(c) => <input {...c} name="scheduleSummary" maxLength={240} defaultValue={current?.scheduleSummary ?? ""} placeholder="Contoh: Senin–Jumat, 09.00–17.00" className={FIELD_INPUT} autoComplete="off" />}
        </Field>
        <Field label="Gelar tambahan" optional>
          {(c) => <input {...c} name="title" maxLength={120} defaultValue={current?.title ?? ""} placeholder="Contoh: Sp.DVE" className={FIELD_INPUT} autoComplete="off" />}
        </Field>
        <Field label="Fokus layanan" optional help="Paling banyak 12 baris. Tulis fakta saja, tanpa promosi, harga, testimoni, atau kata superlatif.">
          {(c) => <textarea {...c} name="focusAreas" rows={3} defaultValue={current?.focusAreas.join("\n") ?? ""} placeholder={"Satu per baris, contoh:\nPerawatan jerawat"} className={FIELD_TEXTAREA} />}
        </Field>
        <FormRow label="Yang ikut tampil">
          <div role="group" aria-label="Yang ikut tampil" className="-my-1.5 grid min-w-0 gap-1">
            <label className={check}>
              <input type="checkbox" className={box} name="showTitleAndSip" defaultChecked={current?.showTitleAndSip ?? false} />
              <span>Tampilkan gelar tambahan dan nomor SIP, bila dinyalakan di Situs Klinik</span>
            </label>
            <label className={check}>
              <input type="checkbox" className={box} name="showPhoto" checked={showPhoto} onChange={(e) => { setShowPhoto(e.target.checked); setPhoto(null); }} />
              <span>Tampilkan foto</span>
            </label>
            {current?.photoRef && <p className={FIELD_HINT}>Foto yang sekarang tampil ikut terhapus saat persetujuan diperbarui. Pilih fotonya lagi bila masih ingin ditampilkan.</p>}
            {showPhoto && <PhotoField onReady={setPhoto} />}
          </div>
        </FormRow>
        {!own && (
          <Field label="Bukti persetujuan dokter" help="Tulis di mana pernyataan setuju dari dokter disimpan.">
            {(c) => <input {...c} name="acknowledgementRef" required minLength={3} maxLength={120} placeholder="Contoh: Formulir 20 Des 2026" className={FIELD_INPUT} autoComplete="off" />}
          </Field>
        )}
        <FormRow label="Pernyataan">
          <label className={`${check} -my-1.5`}>
            <input type="checkbox" className={box} name="agree" required />
            <span>{own ? "Saya setuju data di atas tampil di situs publik klinik. Persetujuan ini bisa saya tarik kapan saja."
              : "Dokter ini sudah menyatakan setuju data di atas tampil di situs publik klinik."}</span>
          </label>
        </FormRow>
      </FormSection>
    </form>
  );
}

export function WithdrawConsentForm({ ctx, staffId, name }: { ctx: RenderedContext; staffId: string; name: string }) {
  const [s, act, pending] = useActionState<DoctorConsentState, FormData>(withdrawDoctorConsentAction, {});
  return (
    <form action={act} aria-label="Tarik persetujuan" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} />
      <Key key={s.n ?? 0} />
      <input type="hidden" name="staffId" value={staffId} />
      <ConfirmSubmit label="Tarik Persetujuan" pending={pending} ask={`Tarik persetujuan ${name}? Halaman dan fotonya langsung hilang dari situs, dan foto dihapus.`} />
      <Refusal s={s} />
    </form>
  );
}
