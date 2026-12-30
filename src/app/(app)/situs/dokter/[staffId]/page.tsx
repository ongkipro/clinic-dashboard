// Persetujuan Dokter › one doctor (PR-66, UX-50, DEC-130): what the public site shows about them, recording or renewing the consent, and
// withdrawing it (the public page and the photo go at once). The form and the withdrawal show only to roles that may use them, and the
// form only while the person is an active doctor.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ROLE_LABEL } from "../../../../../components/shell/nav";
import { FormFoot, FormSection } from "../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../components/templates/templates";
import { Notice } from "../../../../../components/ui/notice";
import { LoadingList, PermissionState, SuccessNotice } from "../../../../../components/ui/states";
import { hoursDiffer, readRoster } from "../../../../../modules/public-site";
import { DOCTOR_CONSENT_READERS, loadDoctorConsents, loadDoctorHours } from "../data";
import { DoctorConsentForm, WithdrawConsentForm } from "../forms";
import { doctorNote, NO_PROPOSAL, siteNote, suggestSlug, when } from "../labels";
import { PromoRules } from "../../../../../components/templates/promo-rules";

export const metadata: Metadata = { title: "Persetujuan Dokter" };
const DONE: Record<string, string> = { disetujui: "Persetujuan tersimpan.", ditarik: "Persetujuan ditarik. Dokter tidak lagi tampil di situs." };
const as = (role: string) => (ROLE_LABEL as Record<string, string>)[role] ?? role;
type SP = Record<string, string | string[] | undefined>;

async function Body({ params, searchParams }: { params: Promise<{ staffId: string }>; searchParams: Promise<SP> }) {
  const { staffId } = await params;
  const sp = await searchParams;
  const d = await loadDoctorConsents();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title="Persetujuan Dokter" object="persetujuan dokter" roles={DOCTOR_CONSENT_READERS} />;
  const x = d.doctors.find((r) => r.staffId === staffId);
  if (!x) notFound();
  const own = d.role === "doctor";
  const c = x.active;
  const hours = x.isDoctor ? await loadDoctorHours(x.staffId) : null;
  const roster = readRoster(hours);
  const scheduleDiffers = roster.proposal !== null && hoursDiffer(c?.scheduleSummary, roster.parts, hours?.branches ?? []);
  const note = (c && doctorNote(x)) ?? siteNote(d.site);
  const done = typeof sp.ok === "string" && Object.hasOwn(DONE, sp.ok) ? DONE[sp.ok] : undefined;
  const titles = c?.showTitleAndSip ? (d.site && !d.site.titlesAllowed ? "Disetujui dokter, tetapi belum diizinkan di Situs Klinik" : "Ya, bila dinyalakan di Situs Klinik") : "Tidak";
  const facts: [string, string][] = c ? [
    ["Nama di situs", c.displayName],
    ["Alamat halaman", `/dokter/${c.publicSlug}`],
    ["Jadwal praktik", c.scheduleSummary ?? "Tidak diisi"],
    ["Fokus layanan", c.focusAreas.join(", ") || "Tidak diisi"],
    ["Gelar tambahan", c.title ?? "Tidak diisi"],
    ["Tampilkan gelar dan SIP", titles],
    ["Foto", c.photoRef ? "Ada" : "Tidak ada"],
    ["Dicatat", `${when(c.grantedAt)} sebagai ${as(c.grantedAs)}`],
    ...(c.acknowledgementRef ? [["Bukti persetujuan", c.acknowledgementRef] as [string, string]] : []),
  ] : [];
  const none = `Belum ada persetujuan aktif, jadi ${own ? "Anda" : "dokter ini"} tidak tampil di situs.`;
  return (
    <>
      <PageTitle title={own ? "Tampil di Situs Klinik" : x.name} avatar={own ? undefined : true} role={own ? undefined : "Dokter"}
        back={own ? { label: "Profil & Keamanan", href: "/saya/keamanan" } : { label: "Persetujuan Dokter", href: "/situs/dokter" }}
        subtitle={own ? "Anda yang menentukan apakah profil Anda tampil di situs publik klinik." : `${x.isDoctor ? "Dokter" : "Sudah bukan dokter aktif"} · persetujuan tampil di situs publik klinik`}
        status={c && x.isDoctor ? { tone: "success", label: "Setuju" } : { tone: "neutral", label: "Tidak tampil" }} />
      {done && <SuccessNotice message={done} />}
      {c && (
        <FormSection title="Persetujuan sekarang" description={note ?? undefined} stacked
          foot={d.canRecord && <FormFoot><WithdrawConsentForm key={c.id} ctx={d.ctx} staffId={x.staffId} name={x.name} /></FormFoot>}>
          {scheduleDiffers && (
            <Notice tone="warning">
              {`Jadwal Praktik sekarang: ${roster.proposal}. Berbeda dengan yang tertulis di situs.${d.canRecord && x.isDoctor ? " Perbarui persetujuan di bawah bila situs perlu ikut berubah." : ""}`}
            </Notice>
          )}
          <dl className="m-0 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-x-6 gap-y-4 text-sm">
            {facts.map(([k, v]) => (
              <div key={k} className="grid min-w-0 content-start gap-0.5">
                <dt className="text-xs text-muted-foreground">{k}</dt><dd className="m-0 [overflow-wrap:anywhere]">{v}</dd>
              </div>
            ))}
          </dl>
        </FormSection>
      )}
      {d.canRecord && x.isDoctor ? (
        <DoctorConsentForm key={c ? c.id : `baru-${x.history[0]?.id ?? ""}`} ctx={d.ctx} staffId={x.staffId} name={x.name} slug={suggestSlug(x.name)} own={own} current={c} proposal={roster.proposal} noProposal={roster.proposal === null ? NO_PROPOSAL[roster.why] : undefined}
          intro={c ? undefined : [none, note].filter(Boolean).join(" ")} />
      ) : (
        <FormSection title={c ? "Perbarui persetujuan" : "Catat persetujuan"}
          description={[!c && none, x.isDoctor ? "Persetujuan dicatat oleh dokter sendiri, Owner, atau Penanggung Jawab Klinik." : "Persetujuan baru hanya bisa dicatat untuk dokter aktif.", !c && note].filter(Boolean).join(" ")}>{null}</FormSection>
      )}
      {d.canRecord && x.isDoctor && <PromoRules />}
      {x.history.length > 0 && (
        <FormSection title="Riwayat" stacked>
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {x.history.map((h) => (
              <li key={h.id} className="py-2.5 text-sm text-muted-foreground first:pt-0 last:pb-0 [overflow-wrap:anywhere]">
                {`Disetujui ${when(h.grantedAt)} sebagai ${as(h.grantedAs)}. ${h.withdrawalReason === "superseded_by_new_consent" ? "Diganti" : "Ditarik"} ${h.withdrawnAt ? when(h.withdrawnAt) : ""}${h.withdrawnAs ? ` sebagai ${as(h.withdrawnAs)}` : ""}.`}
              </li>
            ))}
          </ul>
        </FormSection>
      )}
    </>
  );
}

export default function DoctorConsentPage({ params, searchParams }: { params: Promise<{ staffId: string }>; searchParams: Promise<SP> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} record />}>
        <Body params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
