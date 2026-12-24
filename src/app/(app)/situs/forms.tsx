"use client";
// Client forms for Situs Klinik admin (UX-50, PR-64, PR-65; T-123). React resets a form after every action, which would throw away what was
// typed when the server refuses: the two long forms stop that reset (no picker in them listens for it, HYG-AUDIT-96).
import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormColumns, FormFoot, FormRow, FormSection } from "../../../components/templates/form-page";
import { Button } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FormNotice } from "../../../components/ui/form-notice";
import { FIELD_HINT, FIELD_INPUT, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { SubmitButton } from "../../../components/ui/submit-button";
import { useTrackUnsaved } from "../../../components/ui/unsaved";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { AdminServiceWebRow, SiteSettingsRow } from "../../../modules/public-site";
import { ConfirmSubmit } from "../kasir/confirm";
import { suggestSlug } from "./dokter/labels";
import {
  approveWebReviewAction,
  publishSiteAction,
  saveSiteSettingsAction,
  saveWebFieldAction,
  unpublishSiteAction,
  type SitusActionState,
} from "./actions";

const keepTyped = (e: React.FormEvent<HTMLFormElement>) => e.preventDefault();
// As many columns as fit the card itself, never the window.
const PAIR = "grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] items-start gap-3";
const CHECK = "flex min-h-[var(--target)] min-w-0 items-center gap-2.5 py-1 text-sm";

function Check({ name, on, disabled, children }: { name: string; on: boolean; disabled?: boolean; children: React.ReactNode }) {
  return (
    <label className={`${CHECK} ${disabled ? "text-muted-foreground" : ""}`}>
      <input type="checkbox" name={name} defaultChecked={on} disabled={disabled} className="size-4 shrink-0 accent-[var(--tint)]" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </label>
  );
}

export function SiteSettingsForm({
  ctx,
  site,
  suggestedSlug,
  counselGateOpen,
}: {
  ctx: RenderedContext;
  site: SiteSettingsRow | null;
  suggestedSlug: string;
  counselGateOpen: boolean;
}) {
  const [state, action] = useActionState<SitusActionState, FormData>(saveSiteSettingsAction, {});
  const slugLocked = Boolean(site?.firstPublishedAt);
  const form = useRef<HTMLFormElement>(null);
  useTrackUnsaved("situs-identitas", form, state); // the sections stand beside the form: a link asks before typed text is left
  const [hex, setHex] = useState(site?.accentHex ?? "#007AFF");

  return (
    <form ref={form} action={action} onReset={keepTyped} aria-label="Identitas situs" className="grid min-w-0">
      <ContextFields ctx={ctx} />
      {/* F2-16: site_save_settings overwrites hero_photo with what is posted: carry the stored value through unchanged so a text
          edit never erases it. The photo itself is set by Unggah Foto Utama (media-form.tsx, HYG-AUDIT-10). */}
      <input type="hidden" name="heroPhoto" value={site?.heroPhoto ?? ""} />

      <FormSection title="Identitas" description="Nama, alamat dan halaman yang dilihat calon pasien."
        foot={(
          <div className="grid min-w-0 gap-3">
            <FormNotice answer={state} />
            <FormFoot note="Tampil di situs setelah diterbitkan."><SubmitButton>Simpan Pengaturan Situs</SubmitButton></FormFoot>
          </div>
        )}>
        <Field label="Nama klinik di situs" help="Contoh: Klinik Estetika Anda">
          {(c) => <input {...c} name="brandName" maxLength={120} defaultValue={site?.brandName ?? ""} placeholder="Nama klinik" required className={FIELD_INPUT} />}
        </Field>
        <Field label="Alamat situs" help={slugLocked ? "Terkunci sejak situs pertama kali terbit." : "Bagian akhir alamat, contoh: klinik-estetika. Terkunci setelah situs pertama kali terbit."}>
          {(c) => (
            <FormInput {...c} name="slug" lock="slug" defaultValue={site?.slug ?? suggestedSlug} placeholder="nama-klinik" readOnly={slugLocked} required
              className="read-only:bg-[var(--surface-2)] read-only:text-[var(--label-2)]" />
          )}
        </Field>
        <Field label="Ringkasan satu baris" optional help="Contoh: Klinik perawatan kulit dengan evaluasi dokter. Paling panjang 160 huruf.">
          {(c) => <input {...c} name="oneLine" defaultValue={site?.oneLine ?? ""} placeholder="Tentang klinik" maxLength={160} className={FIELD_INPUT} />}
        </Field>
        <Field label="Warna aksen" help="Warna tombol dan tautan di situs. Pilih warnanya, atau tulis kodenya.">
          {(c) => (
            <div className="flex min-w-0 max-w-xs items-center gap-2">
              {/* the picker only fills the field beside it; the field is what is posted */}
              <input type="color" aria-label="Pilih warna aksen" value={/^#[0-9a-f]{6}$/i.test(hex) ? hex.toLowerCase() : "#007aff"} onChange={(e) => setHex(e.target.value.toUpperCase())}
                className="size-9 max-md:size-[44px] pointer-coarse:size-[44px] shrink-0 cursor-pointer rounded-md border border-input bg-background p-1" />
              <FormInput {...c} name="accentHex" lock="hex" maxLength={7} value={hex} onChange={(e) => setHex(e.target.value)} placeholder="#007AFF" />
            </div>
          )}
        </Field>
        <FormRow label="Halaman yang tampil" help="Beranda selalu tampil.">
          <div role="group" aria-label="Halaman yang tampil" className="-my-1.5 grid min-w-0">
            <Check name="showTreatments" on={site?.showTreatments ?? true}>Tampilkan halaman Perawatan</Check>
            <Check name="showBranches" on={site?.showBranches ?? true}>Tampilkan halaman Cabang</Check>
            <Check name="showDoctors" on={site?.showDoctors ?? false}>Tampilkan halaman Dokter (hanya dokter yang sudah setuju)</Check>
          </div>
        </FormRow>
        <FormRow label="Harga dan gelar" help={counselGateOpen ? "Harga biasa boleh tampil bila disertai apa saja yang termasuk. Gelar hanya sebagai keterangan di profil dokter, bukan di kalimat promosi." : "Bisa dinyalakan setelah Owner mengaktifkan isi situs di Kepatuhan."}>
          <div role="group" aria-label="Harga dan gelar" className="-my-1.5 grid min-w-0">
            <Check name="tariffListAllowed" on={site?.tariffListAllowed ?? false} disabled={!counselGateOpen}>Tampilkan harga untuk perawatan yang ditandai</Check>
            <Check name="doctorTitlesAllowed" on={site?.doctorTitlesAllowed ?? false} disabled={!counselGateOpen}>Tampilkan gelar tambahan dokter</Check>
          </div>
        </FormRow>
      </FormSection>
    </form>
  );
}

export function PublishControls({
  ctx,
  state: siteState,
  slug,
  blocked,
  offline,
  last,
}: {
  ctx: RenderedContext;
  state: "draft" | "published" | "unpublished";
  slug: string | null;
  blocked: boolean; // the notice above names what is missing, so there is no button that can only be refused
  offline: "blocked" | "renewed" | null; // published, yet the public page answers "not found" (labels.ts)
  last: string | null;
}) {
  const [pubState, pubAction] = useActionState<SitusActionState, FormData>(publishSiteAction, {});
  const [unpubState, unpubAction, unpubPending] = useActionState<SitusActionState, FormData>(unpublishSiteAction, {});
  const live = siteState === "published";

  const said = [
    offline === "blocked" ? "Situs sudah diterbitkan, tetapi sedang tidak bisa dibuka calon pasien karena hal di atas."
      : offline === "renewed" ? "Isi situs sudah diaktifkan ulang, jadi situs sedang tidak bisa dibuka calon pasien. Terbitkan versi baru supaya tayang lagi."
      : live ? `Situs sedang tayang di alamat /${slug}. Perubahan isi tampil setelah situs diterbitkan lagi.`
      : siteState === "unpublished" ? "Situs sedang diturunkan. Halaman publik dan booking online tidak bisa dibuka."
      : "Situs belum tayang. Hanya staf yang melihat isinya.",
    last && `Terakhir terbit ${last}.`,
  ].filter(Boolean).join(" ");
  // A success line stays only while it is still true.
  const told = Boolean((pubState.error || pubState.ok) && !(pubState.ok && !live)) || Boolean((unpubState.error || unpubState.ok) && !(unpubState.ok && live));

  return (
    <FormSection title="Penerbitan situs" description={said} foot={(!blocked || live || told) && (
      <div className="grid min-w-0 gap-3">
        {/* A refused publish lists its findings under the four checklist headings (F2-08). */}
        {!(pubState.ok && !live) && (
          <FormNotice answer={pubState}>
            {pubState.violations && pubState.violations.length > 0 && (
              <ul className="m-0 list-disc pl-5 text-[0.8125rem] font-normal">
                {pubState.violations.map((v, i) => <li key={i}>{v}</li>)}
              </ul>
            )}
          </FormNotice>
        )}
        {!(unpubState.ok && live) && <FormNotice answer={unpubState} />}
        {(!blocked || live) && (
          <FormFoot>
            {live && (
              <form action={unpubAction} className="grid min-w-0">
                <ContextFields ctx={ctx} />
                {/* HYG-AUDIT-48: taking the whole public site (booking included) offline first asks; Batal goes back. */}
                {/* while posting, one button that says so replaces the question, so "Ya" cannot post twice (review m2) */}
                {unpubPending
                  ? <SubmitButton variant="destructive" aria-disabled pendingLabel="Menurunkan…">Turunkan Situs</SubmitButton>
                  : <ConfirmSubmit label="Turunkan Situs" pending={unpubPending}
                      ask="Turunkan situs? Halaman publik klinik dan booking online tidak bisa dibuka sampai situs diterbitkan lagi." />}
              </form>
            )}
            {!blocked && (
              <form action={pubAction} className="grid min-w-0">
                <ContextFields ctx={ctx} />
                <SubmitButton pendingLabel="Menerbitkan…">{live ? "Terbitkan Versi Baru" : "Terbitkan Situs"}</SubmitButton>
              </form>
            )}
          </FormFoot>
        )}
      </div>
    )}>{null}</FormSection>
  );
}

export function ServiceWebForm({ ctx, service, tariffAllowed }: { ctx: RenderedContext; service: AdminServiceWebRow; tariffAllowed: boolean }) {
  const [state, action] = useActionState<SitusActionState, FormData>(saveWebFieldAction, {});
  const wf = service.webField;
  // No photo can be uploaded for a treatment yet, so its words show only where something is stored: the checklist reads them too.
  const photo = Boolean(wf?.heroPhoto || wf?.heroAlt || wf?.caption);
  const form = useRef<HTMLFormElement>(null);
  useTrackUnsaved("situs-perawatan", form, state);
  return (
    <form ref={form} action={action} onReset={keepTyped} aria-label={`Teks situs ${service.name}`} className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="itemId" value={service.itemId} />
      {/* F2-16: site_save_web_field overwrites every column with what is posted, so the stored photo reference goes back unchanged. */}
      <input type="hidden" name="heroPhoto" value={wf?.heroPhoto ?? ""} />

      <FormColumns side={(
        <FormSection title="Tampil di situs" stacked>
          <div className="-my-1.5 grid min-w-0">
            <Check name="published" on={wf?.published ?? false}>Tampilkan perawatan ini di situs</Check>
            <Check name="publishPrice" on={wf?.publishPrice ?? false}>Tampilkan harga</Check>
            {!tariffAllowed && <p className={`${FIELD_HINT} pb-1.5`}>Harga tampil setelah pilihan harga dinyalakan di bagian Identitas.</p>}
          </div>
          <Field label="Catatan harga" optional help="Contoh: Mulai dari Rp350.000 per sesi. Ikut tampil hanya bila harga ditampilkan.">
            {(c) => <input {...c} name="priceNote" maxLength={200} defaultValue={wf?.priceNote ?? ""} placeholder="Keterangan di samping harga" className={FIELD_INPUT} />}
          </Field>
        </FormSection>
      )}>
        <FormSection title="Isi halaman" stacked>
          <Field label="Tujuan tindakan" help="Contoh: Membantu membersihkan pori dan menenangkan kulit berjerawat. Tanpa kata superlatif, perbandingan, atau janji hasil.">
            {(c) => <textarea {...c} name="purpose" rows={3} maxLength={2000} defaultValue={wf?.purpose ?? ""} placeholder="Manfaat perawatan ini" required className={FIELD_TEXTAREA} />}
          </Field>
          <div className={PAIR}>
            <Field label="Dilakukan oleh" help="Contoh: Dokter atau tenaga medis berwenang">
              {(c) => <input {...c} name="performedBy" maxLength={120} defaultValue={wf?.performedBy ?? ""} placeholder="Nama peran" required className={FIELD_INPUT} />}
            </Field>
            <Field label="Alamat halaman" help="Bagian akhir alamat, contoh: facial-acne">
              {(c) => <FormInput {...c} name="publicSlug" lock="slug" maxLength={128} defaultValue={wf?.publicSlug ?? (suggestSlug(service.name) || service.code.toLowerCase())} placeholder="nama-perawatan" required />}
            </Field>
          </div>
        </FormSection>

        <FormSection title="Pemulihan dan sesi" stacked>
          <Field label="Masa pemulihan" optional help="Contoh: Kemerahan ringan 1 sampai 2 hari">
            {(c) => <input {...c} name="downtime" maxLength={200} defaultValue={wf?.downtime ?? ""} placeholder="Yang dirasakan" className={FIELD_INPUT} />}
          </Field>
          <div className={PAIR}>
            <Field label="Jumlah sesi" optional>
              {(c) => <FormInput {...c} name="sessions" lock="digits" maxLength={2} defaultValue={wf?.sessions ?? ""} placeholder="Contoh: 3" />}
            </Field>
            <Field label="Jarak antar sesi (hari)" optional>
              {(c) => <FormInput {...c} name="intervalDays" lock="digits" maxLength={3} defaultValue={wf?.intervalDays ?? ""} placeholder="Contoh: 14" />}
            </Field>
          </div>
        </FormSection>

        {photo && (
          <FormSection title="Foto utama" description={wf?.heroPhoto ? "Foto yang terpasang tetap dipakai." : undefined} stacked>
            <div className={PAIR}>
              <Field label="Isi foto untuk pembaca layar" optional help="Contoh: Ruang tindakan dengan kursi perawatan">
                {(c) => <input {...c} name="heroAlt" defaultValue={wf?.heroAlt ?? ""} maxLength={160} placeholder="Apa yang terlihat" className={FIELD_INPUT} />}
              </Field>
              <Field label="Keterangan foto" optional help="Contoh: Ruang tindakan cabang Kemang">
                {(c) => <input {...c} name="caption" defaultValue={wf?.caption ?? ""} maxLength={240} placeholder="Teks di bawah foto" className={FIELD_INPUT} />}
              </Field>
            </div>
          </FormSection>
        )}
      </FormColumns>

      <FormNotice answer={state} />
      <FormFoot>
        <Button variant="ghost" asChild><Link href="/situs?bagian=perawatan">Batal</Link></Button>
        <SubmitButton>Simpan Teks Perawatan</SubmitButton>
      </FormFoot>
    </form>
  );
}

// The clinical review: exactly the stored revision, so the approval names its version and fingerprint (expectedVersion, expectedArtifactSha).
export function ServiceReview({ ctx, service, webField: wf, reviewed, primary }: {
  ctx: RenderedContext; service: AdminServiceWebRow; webField: NonNullable<AdminServiceWebRow["webField"]>; reviewed: boolean; primary: boolean;
}) {
  const [state, action] = useActionState<SitusActionState, FormData>(approveWebReviewAction, {});
  const facts: [string, string][] = [
    ["Tujuan tindakan", wf.purpose],
    ["Dilakukan oleh", wf.performedBy],
    ["Durasi", service.durationMin ? `${service.durationMin} menit` : "Tidak diisi"],
    ["Masa pemulihan", wf.downtime ?? "Tidak diisi"],
    ["Jumlah sesi", wf.sessions ? `${wf.sessions} sesi` : "Tidak diisi"],
    ["Jarak antar sesi", wf.intervalDays ? `${wf.intervalDays} hari` : "Tidak diisi"],
    ["Kontraindikasi di katalog", service.contraindications ?? "Tidak diisi"],
    ["Alamat halaman", `/${wf.publicSlug}`],
    ...(wf.heroPhoto || wf.heroAlt || wf.caption
      ? [["Foto", wf.heroPhoto ? "Terpasang" : "Belum ada"], ["Isi foto untuk pembaca layar", wf.heroAlt ?? "Tidak diisi"], ["Keterangan foto", wf.caption ?? "Tidak diisi"]] as [string, string][]
      : []),
  ];
  // The approval line stays only while the stored text is still the approved one.
  const told = Boolean(state.error || (state.ok && reviewed));
  return (
    <FormSection title="Tinjauan klinis" stacked
      description={reviewed ? "Teks tersimpan ini sudah ditinjau dan boleh terbit." : "Teks tersimpan ini belum ditinjau. Situs tidak bisa memuatnya sebelum disetujui."}
      foot={(!reviewed || told) && (
        <div className="grid min-w-0 gap-3">
          {told && <FormNotice answer={state} />}
          {!reviewed && (
            <form action={action}>
              <ContextFields ctx={ctx} />
              <input type="hidden" name="itemId" value={service.itemId} />
              <input type="hidden" name="expectedVersion" value={String(service.activeVersion)} />
              <input type="hidden" name="expectedArtifactSha" value={wf.currentArtifactSha} />
              <FormFoot><SubmitButton variant={primary ? "default" : "outline"} pendingLabel="Menyetujui…">Setujui Teks Ini</SubmitButton></FormFoot>
            </form>
          )}
        </div>
      )}>
      <div className="@container min-w-0">
        <dl className="m-0 grid min-w-0 divide-y divide-border text-sm">
          {facts.map(([k, v]) => (
            <div key={k} className="grid min-w-0 gap-x-6 gap-y-0.5 py-2.5 first:pt-0 @min-[36rem]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="m-0 min-w-0 text-foreground [overflow-wrap:anywhere]">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      <Disclosure summary="Detail teknis">
        <p className={`${FIELD_HINT} pb-1`}>{`Versi katalog ${service.activeVersion}. Kode teks ${wf.currentArtifactSha}.`}</p>
      </Disclosure>
    </FormSection>
  );
}
