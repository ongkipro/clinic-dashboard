"use client";
// Client forms for Situs Klinik admin (UX-50, PR-64, PR-65; T-123).
import Link from "next/link";
import { useActionState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormInput } from "../../../components/ui/form-input";
import { StatusBadge } from "../../../components/ui/status-badge";
import { ConfirmSubmit } from "../kasir/confirm";
import { Button } from "../../../components/ui/button";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { AdminServiceWebRow, SiteSettingsRow } from "../../../modules/public-site";
import {
  approveWebReviewAction,
  publishSiteAction,
  saveSiteSettingsAction,
  saveWebFieldAction,
  unpublishSiteAction,
  type SitusActionState,
} from "./actions";

function Feedback({ state }: { state: SitusActionState }) {
  if (!state.error && !state.ok) return null;
  return (
    <div
      role="status"
      className={
        state.error
          ? "grid gap-1.5 rounded-[var(--radius-field)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-[0.875rem] text-[var(--danger)]"
          : "rounded-[var(--radius-field)] bg-[var(--success-soft)] px-3.5 py-2.5 text-[0.875rem] text-[var(--success)]"
      }
    >
      <p className="m-0 font-medium">{state.error ?? state.ok}</p>
      {state.violations && state.violations.length > 0 && (
        <ul className="m-0 list-disc pl-5 text-[0.8125rem]">
          {state.violations.map((v, i) => (
            <li key={i}>{v}</li>
          ))}
        </ul>
      )}
    </div>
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
  const [state, action, pending] = useActionState<SitusActionState, FormData>(saveSiteSettingsAction, {});
  const slugLocked = Boolean(site?.firstPublishedAt);

  return (
    <form action={action} className="grid w-full max-w-3xl min-w-0 gap-4 rounded-[var(--radius-group)] border border-border bg-card p-5 shadow-xs">
      <ContextFields ctx={ctx} />
      {/* F2-16: site_save_settings overwrites hero_photo with what is posted: carry the stored value through unchanged so a text
          edit never erases it. The photo itself is set by Unggah Foto Utama (media-form.tsx, HYG-AUDIT-10). */}
      <input type="hidden" name="heroPhoto" value={site?.heroPhoto ?? ""} />
      <h2 className="m-0 text-base font-semibold text-foreground">Identitas &amp; Bagian Situs</h2>

      <div className="grid min-w-0 gap-3 min-[900px]:grid-cols-2 items-start">
        <label className="grid min-w-0 gap-1 text-[0.875rem]">
          <span className="font-medium">Slug Situs</span>
          <FormInput
            name="slug"
            lock="slug"
            defaultValue={site?.slug ?? suggestedSlug}
            placeholder="Contoh: klinik-estetika"
            readOnly={slugLocked}
            required
            className="read-only:bg-[var(--surface-2)] read-only:text-[var(--label-2)]"
          />
          <span className="text-[0.8125rem] text-[var(--label-2)] [overflow-wrap:anywhere]">
            {slugLocked
              ? "Slug terkunci permanen setelah penerbitan pertama."
              : "Huruf kecil, angka, dan tanda hubung. Terkunci setelah pertama kali terbit."}
          </span>
        </label>

        <label className="grid min-w-0 gap-1 text-[0.875rem]">
          <span className="font-medium">Nama Brand di Situs</span>
          <input
            name="brandName"
            defaultValue={site?.brandName ?? ""}
            placeholder="Contoh: Klinik Estetika Anda"
            required
            className="min-h-[var(--target)] w-full min-w-0 rounded-[var(--radius-field)] border border-[var(--separator)] bg-[var(--bg)] px-3 text-[0.9375rem]"
          />
        </label>

        <label className="grid min-w-0 gap-1 text-[0.875rem]">
          <span className="font-medium">Warna Aksen (Hex)</span>
          <FormInput
            name="accentHex"
            lock="hex"
            maxLength={7}
            defaultValue={site?.accentHex ?? "#007AFF"}
            placeholder="#007AFF"
          />
        </label>

        <label className="grid min-w-0 gap-1 text-[0.875rem]">
          <span className="font-medium">Ringkasan Satu Baris</span>
          <input
            name="oneLine"
            defaultValue={site?.oneLine ?? ""}
            placeholder="Klinik perawatan kulit dengan evaluasi dokter."
            maxLength={160}
            className="min-h-[var(--target)] w-full min-w-0 rounded-[var(--radius-field)] border border-[var(--separator)] bg-[var(--bg)] px-3 text-[0.9375rem]"
          />
        </label>
      </div>

      <fieldset className="m-0 grid gap-2 border-0 p-0">
        <legend className="mb-1 text-[0.875rem] font-medium">Bagian Aktif</legend>
        <label className="flex min-h-[var(--target)] items-center gap-2.5 text-[0.9375rem]">
          <input type="checkbox" name="showTreatments" defaultChecked={site?.showTreatments ?? true} />
          <span>Tampilkan halaman Perawatan</span>
        </label>
        <label className="flex min-h-[var(--target)] items-center gap-2.5 text-[0.9375rem]">
          <input type="checkbox" name="showBranches" defaultChecked={site?.showBranches ?? true} />
          <span>Tampilkan halaman Cabang</span>
        </label>
        <label className="flex min-h-[var(--target)] items-center gap-2.5 text-[0.9375rem]">
          <input type="checkbox" name="showDoctors" defaultChecked={site?.showDoctors ?? false} />
          <span>Tampilkan halaman Dokter (hanya dokter dengan persetujuan aktif)</span>
        </label>
      </fieldset>

      <fieldset className="m-0 grid gap-2 border-t border-[var(--separator)] px-0 pb-0 pt-3">
        <legend className="mb-1 text-[0.875rem] font-medium">Izin Tambahan Sesuai Pendapat Hukum Situs</legend>
        {!counselGateOpen && (
          <p className="m-0 text-xs text-muted-foreground">Terbuka setelah bukti pendapat hukum situs disetujui di Kepatuhan.</p>
        )}
        <label className={`flex min-h-[var(--target)] items-center gap-2.5 text-[0.9375rem] ${counselGateOpen ? "" : "text-muted-foreground"}`}>
          <input
            type="checkbox"
            name="tariffListAllowed"
            defaultChecked={site?.tariffListAllowed ?? false}
            disabled={!counselGateOpen}
          />
          <span>Izinkan tampilan angka tarif untuk layanan yang ditandai &ldquo;Tampilkan Harga&rdquo;</span>
        </label>
        <label className={`flex min-h-[var(--target)] items-center gap-2.5 text-[0.9375rem] ${counselGateOpen ? "" : "text-muted-foreground"}`}>
          <input
            type="checkbox"
            name="doctorTitlesAllowed"
            defaultChecked={site?.doctorTitlesAllowed ?? false}
            disabled={!counselGateOpen}
          />
          <span>Izinkan tampilan gelar tambahan dokter (terikat bukti hukum saat ini)</span>
        </label>
      </fieldset>

      <Feedback state={state} />

      <div>
        <button
          type="submit"
          disabled={pending}
          className="inline-flex min-h-[var(--target)] cursor-pointer items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow-xs hover:bg-tint-pressed disabled:opacity-50"
        >
          {pending ? "Menyimpan..." : "Simpan Pengaturan Situs"}
        </button>
      </div>
    </form>
  );
}

export function PublishControls({
  ctx,
  state: siteState,
  counselGateOpen,
  hasActiveBranch,
  blockers,
}: {
  ctx: RenderedContext;
  state: "draft" | "published" | "unpublished";
  counselGateOpen: boolean;
  hasActiveBranch: boolean;
  blockers: { text: string; href: string; link: string }[];
}) {
  const [pubState, pubAction, pubPending] = useActionState<SitusActionState, FormData>(publishSiteAction, {});
  const [unpubState, unpubAction, unpubPending] = useActionState<SitusActionState, FormData>(unpublishSiteAction, {});

  return (
    <div className="grid w-full max-w-3xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-5 shadow-xs">
      <h2 className="m-0 text-base font-semibold text-foreground">Penerbitan Situs</h2>
      {blockers.length > 0 && (
        <ul aria-label="Yang masih menghalangi penerbitan" className="m-0 grid list-none gap-1.5 p-0">
          {blockers.map((b) => (
            <li key={b.href} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span className="text-foreground [overflow-wrap:anywhere]">Terkunci: {b.text}.</span>
              <Link href={b.href} className="inline-flex min-h-[var(--target)] items-center font-semibold text-primary">{b.link}</Link>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-3">
        <form action={pubAction}>
          <ContextFields ctx={ctx} />
          <button
            type="submit"
            disabled={pubPending || !counselGateOpen || !hasActiveBranch}
            className="inline-flex min-h-[var(--target)] cursor-pointer items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow-xs hover:bg-tint-pressed disabled:opacity-45"
          >
            {pubPending ? "Menerbitkan..." : siteState === "published" ? "Terbitkan Versi Baru" : "Terbitkan Situs"}
          </button>
        </form>

        {siteState === "published" && (
          <form action={unpubAction} className="grid min-w-0">
            <ContextFields ctx={ctx} />
            {/* HYG-AUDIT-48: taking the whole public site (booking included) offline first asks; Batal goes back. */}
            {/* while posting, one disabled button replaces the question, so "Ya" cannot post twice (review m2) */}
            {unpubPending
              ? <Button type="button" variant="destructive" disabled className="justify-self-start">Menurunkan…</Button>
              : <ConfirmSubmit label="Turunkan Situs" pending={unpubPending}
                  ask="Turunkan situs? Halaman publik klinik dan booking online tidak bisa dibuka sampai situs diterbitkan lagi." />}
          </form>
        )}
      </div>
      <Feedback state={pubState} />
      <Feedback state={unpubState} />
    </div>
  );
}

export function ServiceWebFieldCard({
  ctx,
  service,
  canApproveClinical,
  canEdit,
}: {
  ctx: RenderedContext;
  service: AdminServiceWebRow;
  canApproveClinical: boolean;
  canEdit: boolean;
}) {
  const [saveState, saveAction, savePending] = useActionState<SitusActionState, FormData>(saveWebFieldAction, {});
  const [revState, revAction, revPending] = useActionState<SitusActionState, FormData>(approveWebReviewAction, {});
  const wf = service.webField;
  const reviewedCurrent =
    wf !== null &&
    wf.clinicalReviewCurrent &&
    wf.clinicalReviewedVersion === service.activeVersion &&
    wf.clinicalReviewedArtifactSha === wf.currentArtifactSha;

  return (
    <div className="grid w-full max-w-3xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-5 shadow-xs">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0">
          <h3 className="m-0 text-base font-semibold [overflow-wrap:anywhere]">{service.name}</h3>
          <p className="m-0 text-xs text-muted-foreground">
            Kode {service.code} · Versi katalog v{service.activeVersion}
          </p>
        </div>
        <StatusBadge tone={reviewedCurrent ? "success" : "warning"}>
          {reviewedCurrent ? "Sudah ditinjau klinis" : wf ? "Menunggu tinjauan klinis" : "Belum diisi"}
        </StatusBadge>
      </div>

      {!canEdit && !wf && (
        <p className="m-0 text-sm text-muted-foreground">Konten situs untuk perawatan ini belum diisi.</p>
      )}

      {canEdit && (
      <form action={saveAction} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />
        <input type="hidden" name="itemId" value={service.itemId} />
        {/* F2-16: site_save_web_field overwrites every column with what is posted. No uploader exists yet, so the
            stored hero photo reference goes back unchanged; interval, alt text and caption are editable below. */}
        <input type="hidden" name="heroPhoto" value={wf?.heroPhoto ?? ""} />

        <div className="grid min-w-0 gap-3 min-[900px]:grid-cols-2 items-start">
          <label className="grid min-w-0 gap-1 text-[0.875rem]">
            <span className="font-medium">Slug Halaman Perawatan</span>
            <FormInput
              name="publicSlug"
              lock="slug"
              defaultValue={wf?.publicSlug ?? service.code.toLowerCase()}
              placeholder="Contoh: facial-acne"
              required
            />
          </label>

          <label className="grid min-w-0 gap-1 text-[0.875rem]">
            <span className="font-medium">Dilakukan Oleh</span>
            <input
              name="performedBy"
              defaultValue={wf?.performedBy ?? "Dokter atau tenaga medis berwenang"}
              placeholder="Contoh: Dokter atau tenaga medis berwenang"
              required
              className="min-h-[var(--target)] w-full min-w-0 rounded-[var(--radius-field)] border border-[var(--separator)] bg-[var(--bg)] px-3 text-[0.9375rem]"
            />
          </label>
        </div>

        <label className="grid min-w-0 gap-1 text-[0.875rem]">
          <span className="font-medium">Tujuan Tindakan</span>
          <textarea
            name="purpose"
            rows={2}
            defaultValue={wf?.purpose ?? ""}
            placeholder="Contoh: Membantu membersihkan pori dan menenangkan kulit berjerawat"
            required
            className="w-full min-w-0 rounded-[var(--radius-field)] border border-[var(--separator)] bg-[var(--bg)] p-3 text-[0.9375rem]"
          />
          <span className="text-xs text-muted-foreground">Bahasa netral: tanpa superlatif, perbandingan, atau janji hasil.</span>
        </label>

        <div className="grid min-w-0 gap-3 min-[900px]:grid-cols-3 items-start">
          <label className="grid min-w-0 gap-1 text-[0.875rem]">
            <span className="font-medium">Masa Pemulihan</span>
            <input
              name="downtime"
              defaultValue={wf?.downtime ?? ""}
              placeholder="Contoh: Kemerahan ringan 1–2 hari"
              className="min-h-[var(--target)] w-full min-w-0 rounded-[var(--radius-field)] border border-[var(--separator)] bg-[var(--bg)] px-3 text-[0.9375rem]"
            />
          </label>
          <label className="grid min-w-0 gap-1 text-[0.875rem]">
            <span className="font-medium">Jumlah Sesi</span>
            <FormInput
              name="sessions"
              lock="digits"
              maxLength={2}
              defaultValue={wf?.sessions ?? ""}
              placeholder="Contoh: 3"
            />
          </label>
          <label className="grid min-w-0 gap-1 text-[0.875rem]">
            <span className="font-medium">Jarak Antar Sesi (Hari)</span>
            <FormInput
              name="intervalDays"
              lock="digits"
              maxLength={3}
              defaultValue={wf?.intervalDays ?? ""}
              placeholder="Contoh: 14"
            />
          </label>
        </div>

        <label className="grid min-w-0 gap-1 text-[0.875rem]">
          <span className="font-medium">Catatan Tarif (Hanya Jika Tarif Terbit)</span>
          <input
            name="priceNote"
            defaultValue={wf?.priceNote ?? ""}
            placeholder="Contoh: Mulai dari Rp350.000 per sesi"
            className="min-h-[var(--target)] w-full min-w-0 rounded-[var(--radius-field)] border border-[var(--separator)] bg-[var(--bg)] px-3 text-[0.9375rem]"
          />
        </label>

        <fieldset className="m-0 grid min-w-0 gap-3 border-t border-[var(--separator)] px-0 pb-0 pt-3">
          <legend className="mb-1 text-[0.875rem] font-medium">Foto Utama</legend>
          <p className="m-0 text-[0.8125rem] text-[var(--label-2)] [overflow-wrap:anywhere]">
            {wf?.heroPhoto
              ? "Foto sudah terpasang dan tetap dipakai saat konten ini disimpan."
              : "Belum ada foto. Unggah foto belum tersedia di halaman ini."}
          </p>
          <div className="grid min-w-0 gap-3 min-[900px]:grid-cols-2 items-start">
            <label className="grid min-w-0 gap-1 text-[0.875rem]">
              <span className="font-medium">Teks Alternatif Foto</span>
              <input
                name="heroAlt"
                defaultValue={wf?.heroAlt ?? ""}
                maxLength={160}
                placeholder="Contoh: Ruang tindakan dengan kursi perawatan"
                className="min-h-[var(--target)] w-full min-w-0 rounded-[var(--radius-field)] border border-[var(--separator)] bg-[var(--bg)] px-3 text-[0.9375rem]"
              />
            </label>
            <label className="grid min-w-0 gap-1 text-[0.875rem]">
              <span className="font-medium">Keterangan Foto</span>
              <input
                name="caption"
                defaultValue={wf?.caption ?? ""}
                maxLength={240}
                placeholder="Contoh: Ruang tindakan cabang Kemang"
                className="min-h-[var(--target)] w-full min-w-0 rounded-[var(--radius-field)] border border-[var(--separator)] bg-[var(--bg)] px-3 text-[0.9375rem]"
              />
            </label>
          </div>
        </fieldset>

        <div className="flex flex-wrap gap-5">
          <label className="flex min-h-[var(--target)] items-center gap-2 text-[0.9375rem]">
            <input type="checkbox" name="published" defaultChecked={wf?.published ?? false} />
            <span>Tampilkan di Situs Publik</span>
          </label>
          <label className="flex min-h-[var(--target)] items-center gap-2 text-[0.9375rem]">
            <input type="checkbox" name="publishPrice" defaultChecked={wf?.publishPrice ?? false} />
            <span>Tampilkan Harga (perlu izin tarif dalam bukti pendapat hukum situs)</span>
          </label>
        </div>

        <Feedback state={saveState} />

        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            disabled={savePending}
            className="inline-flex min-h-[var(--target)] cursor-pointer items-center justify-center rounded-lg border border-border bg-secondary px-4 text-sm font-medium text-secondary-foreground hover:bg-secondary-pressed disabled:opacity-45"
          >
            {savePending ? "Menyimpan..." : "Simpan Konten Layanan"}
          </button>
        </div>
      </form>
      )}

      {!canEdit && wf && reviewedCurrent && (
        <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          Teks yang sudah ditinjau: {wf.purpose}
        </p>
      )}

      {canApproveClinical && wf && !reviewedCurrent && (
        <form action={revAction} className="grid min-w-0 gap-3 border-t border-[var(--separator)] pt-3">
          <ContextFields ctx={ctx} />
          <input type="hidden" name="itemId" value={service.itemId} />
          <input type="hidden" name="expectedVersion" value={String(service.activeVersion)} />
          <input type="hidden" name="expectedArtifactSha" value={wf.currentArtifactSha} />
          <div className="grid min-w-0 gap-1.5 rounded-[var(--radius-field)] border border-[var(--separator)] bg-[var(--bg)] p-3 text-[0.8125rem]">
            <p className="m-0 font-semibold text-[var(--label)]">
              Revisi tersimpan yang akan disetujui (v{service.activeVersion} · {wf.currentArtifactSha.slice(0, 12)})
            </p>
            <p className="m-0 text-[var(--label-2)] [overflow-wrap:anywhere]">
              <strong>Nama:</strong> {service.name} · <strong>Slug:</strong> /{wf.publicSlug}
            </p>
            <p className="m-0 text-[var(--label-2)] [overflow-wrap:anywhere]">
              <strong>Tujuan:</strong> {wf.purpose}
            </p>
            <p className="m-0 text-[var(--label-2)] [overflow-wrap:anywhere]">
              <strong>Pelaksana:</strong> {wf.performedBy}
              {service.durationMin ? ` · Durasi ${service.durationMin} menit` : ""}
              {wf.downtime ? ` · Pemulihan: ${wf.downtime}` : ""}
              {wf.sessions ? ` · ${wf.sessions} sesi${wf.intervalDays ? ` (jarak ${wf.intervalDays} hari)` : ""}` : ""}
            </p>
            <p className="m-0 text-[var(--label-2)] [overflow-wrap:anywhere]">
              <strong>Kontraindikasi katalog:</strong> {service.contraindications ?? "Tidak ada"}
            </p>
            {(wf.heroPhoto || wf.heroAlt || wf.caption) && (
              <p className="m-0 text-[var(--label-2)] [overflow-wrap:anywhere]">
                <strong>Foto:</strong> {wf.heroPhoto ? "terpasang" : "belum ada"} · <strong>Teks alternatif:</strong> {wf.heroAlt ?? "-"} ·{" "}
                <strong>Keterangan:</strong> {wf.caption ?? "-"}
              </p>
            )}
          </div>
          <Feedback state={revState} />
          <div>
            <button
              type="submit"
              disabled={revPending}
              className="inline-flex min-h-[var(--target)] cursor-pointer items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow-xs hover:bg-tint-pressed disabled:opacity-45"
            >
              {revPending ? "Menyetujui..." : "Setujui Review Klinis Revisi Ini"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
