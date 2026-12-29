// Konsol Vendor › Profil Vendor (UX-34, 19 §3; T-129 + HYG-024). Platform owner only; reads canonical vendor_profile + T-120 vendor_go_live_blockers().
// One label/value row per field (the flowing list put each value beside the next field's label at 390 px and 200 % text), Indonesian
// labels for the stored codes, Indonesian dates.
// HYG-AUDIT-2: G-28 Ubah Profil and the residency opinion (UX-34, PR-55, H-02d) and A-19 Kepatuhan Vendor (PR-97 vendor-level
// evidence: submit, approve by another platform owner, revoke) through the console's JSON routes (profile-forms.tsx).
// Four tabs (?bagian=): facts first; ?ubah= opens one form of that tab in place of its facts.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PintuKhususScene } from "../_lib/scene";
import { SectionCard } from "../../../components/dashboard/section-card";
import { FormColumns, FormRow, FormSection } from "../../../components/templates/form-page";
import { buttonVariants } from "../../../components/ui/button";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { Notice } from "../../../components/ui/notice";
import { StatusBadge } from "../../../components/ui/status-badge";
import { formatPhone } from "../../../lib/phone";
import { blockerLabel } from "../../../modules/vendor/checklist/labels";
import { readVendorProfile } from "../../../modules/vendor/console/console";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, mayOpen, PageHead, PermissionState, RefusedScreen, tenantParam } from "../_lib/shell";
import { EvidenceList, IpAllowlistEditor, IpEnforcementForm, ProfileForm, ResidencyForm, StorageForm } from "./profile-forms";
import { SETTINGS_HREF } from "../tagihan/pengaturan/labels";

export const metadata: Metadata = { title: "Profil Perusahaan" };

const HREF = "/vendor/profil";
const TITLE = "Profil Perusahaan";
const LEAD = "Data badan usaha KlinikMu, bukti kepatuhan, lokasi data, dan jaringan yang boleh membuka konsol ini.";

// vendor_profile.storage_locations[].kind (the five kinds vendor_go_live_blockers() requires).
const STORAGE_KIND: Record<string, string> = {
  database: "Basis data",
  object_storage: "Penyimpanan berkas",
  backups: "Cadangan",
  logs: "Log",
  error_tracking: "Pelacakan error",
};
// What vendor_go_live_blockers() names, in the words of this page; any other blocker keeps the shared label.
const FIELD: Record<string, string> = {
  legal_name: "Badan usaha", nib: "NIB", pse_number: "PSE", npwp: "NPWP", meta_business_id: "Meta Business ID",
  website: "Situs", privacy_url: "Kebijakan privasi", support_email: "Email dukungan", support_phone: "Telepon dukungan",
};
const BLOCKER: Record<string, string> = {
  residency_opinion_required: "Pendapat hukum lokasi data belum dicatat",
  residency_opinion_negative: "Pendapat hukum lokasi data negatif",
  residency_opinion_inconclusive: "Pendapat hukum lokasi data tidak tegas",
  vendor_staff_maker_checker: "Tim belum punya Pemilik Platform dan Keuangan yang aktif dengan autentikator (dua orang berbeda)",
};
const blocker = (b: string) => {
  const [kind, key = ""] = b.split(":");
  if (kind === "placeholder" && FIELD[key]) return `${FIELD[key]} masih contoh`;
  if (kind === "storage_undeclared" && STORAGE_KIND[key]) return `Lokasi ${STORAGE_KIND[key].toLowerCase()} belum diisi`;
  return BLOCKER[b] ?? blockerLabel(`vendor:${b}`);
};
// What blocks the opening, under the part of this page where it is put right.
const partOf = (b: string) => (b.startsWith("placeholder:") ? "Identitas" : /^(storage_undeclared:|residency_)/.test(b) ? "Lokasi Data" : "Lainnya");
const PAGE = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4";
const PRIMARY = `${buttonVariants()} no-underline`;
const OUTLINE = `${buttonVariants({ variant: "outline" })} no-underline`;
// The tabs; the first one has no ?bagian=.
const TABS = [
  { key: "identitas", label: "Identitas" },
  { key: "kepatuhan", label: "Kepatuhan" },
  { key: "lokasi", label: "Lokasi Data" },
  { key: "jaringan", label: "Akses Jaringan" },
] as const;
const tabHref = (key: string, edit?: string) => {
  const q = new URLSearchParams({ ...(key === "identitas" ? {} : { bagian: key }), ...(edit ? { ubah: edit } : {}) }).toString();
  return q ? `${HREF}?${q}` : HREF;
};
const OUTCOME: Record<string, string> = { positive: "Positif", negative: "Negatif", inconclusive: "Tidak tegas" };
const COUNTRY: Record<string, string> = { ID: "Indonesia" };
// A calendar date (YYYY-MM-DD): "1 Desember 2026".
const DATE = new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: "UTC" });
// Today in WIB (YYYY-MM-DD), the day the database compares a validity date with.
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
const date = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? DATE.format(new Date(`${v.slice(0, 10)}T00:00:00Z`)) : null);
// HYG-AUDIT-50: the notice each profile-forms.tsx write leads to, shown after its reload (a notice set before reloading was never seen).
const PROFILE_DONE: Record<string, string> = {
  profil: "Profil perusahaan tersimpan.",
  jaringan: "Pengaturan tersimpan.",
  rentang: "Rentang alamat ditambahkan.",
  rentang_hapus: "Rentang alamat dihapus.",
  pendapat: "Pendapat hukum tercatat.",
  keputusan: "Keputusan tersimpan.",
  dicabut: "Bukti dicabut.",
  diajukan: "Bukti diajukan.",
};

export default async function ProfilPage({ searchParams }: { searchParams: Promise<{ tenant?: string | string[]; ok?: string | string[]; bagian?: string | string[]; ubah?: string | string[] }> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const shell = (body: React.ReactNode) => <ConsoleShell user={gate.user} current={HREF}>{body}</ConsoleShell>;
  const denied = () => shell(<PermissionState title={TITLE} href={HREF} art={<PintuKhususScene />} />);
  if (!mayOpen(gate.user.roles, HREF)) return denied();
  const sp = await searchParams;
  if (tenantParam(sp.tenant).kind === "invalid") notFound();
  // HYG-AUDIT-50: the notice after a write's reload (a fixed code, never text from the URL).
  const okKey = String(sp.ok);
  const done = Object.hasOwn(PROFILE_DONE, okKey) ? PROFILE_DONE[okKey] : undefined;
  const tab = TABS.find((x) => x.key === sp.bagian)?.key ?? "identitas";
  const edit = typeof sp.ubah === "string" ? sp.ubah : null;

  let res;
  try {
    res = await readVendorProfile(await vendorPool(), gate.caller);
  } catch (e) {
    console.error("vendor/profil: read failed", (e as { code?: string }).code ?? "unknown");
    res = { ok: false as const, code: "ERR_INTERNAL", reason: "read_error" };
  }
  const head = (
    <PageHead href={HREF} title={TITLE} lead={LEAD} />
  );
  if (!res.ok) {
    if (res.reason === "role_not_held") return denied();
    return shell(
      <div className={PAGE}>
        {head}
        <Notice tone="danger" data-state="error" action={<Link prefetch={false} href={HREF} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Coba Lagi</Link>}>Profil perusahaan belum bisa dimuat.</Notice>
      </div>,
    );
  }

  const { profile, goLiveBlockers, evidence, ipEnforced, allowlistCount, allowlist } = res.data;
  const placeholders = new Set(profile.placeholderFields);
  const mark = (field: string, value: string) => (placeholders.has(field) ? `${value} (contoh, belum diisi)` : value);
  // vendor_go_live_blockers(): the residency opinion is needed only when a storage location is outside Indonesia.
  const allInIndonesia = profile.storageLocations.length > 0 && profile.storageLocations.every((l) => l.country === "ID");
  const opinion = profile.residencyOpinionOutcome
    ? `${OUTCOME[profile.residencyOpinionOutcome] ?? profile.residencyOpinionOutcome} ${[date(profile.residencyOpinionDate), profile.residencyOpinionRef].filter(Boolean).map((x) => ` · ${x}`).join("")}`
    : allInIndonesia
      ? "Tidak diperlukan (semua data di Indonesia)"
      : "Belum ditetapkan";
  const fact = (label: string, value: React.ReactNode) => (
    <FormRow key={label} label={label}><span className="text-sm [overflow-wrap:anywhere]">{value}</span></FormRow>
  );

  // The checksum of evidence waiting for this person's decision never leaves the server: the decider picks the document himself.
  const now = today();
  const items = evidence.map((e) => ({
    ...e,
    sha256: e.state === "submitted" && !e.mine ? null : e.sha256,
    until: e.validUntil ? date(e.validUntil) : null,
    expired: e.validUntil !== null && e.validUntil < now,
  }));
  const approved = items.filter((e) => e.state === "approved" && e.current && !e.expired).length;

  const identity = (
    <FormSection id="identitas" title="Identitas" action={<Link prefetch={false} href={tabHref("identitas", "profil")} className={PRIMARY}>Ubah Identitas</Link>}>
        {fact("Badan usaha", mark("legal_name", profile.legalName))}
        {fact("NIB", mark("nib", profile.nib))}
        {fact("PSE", mark("pse_number", profile.pseNumber))}
        {fact("NPWP", mark("npwp", profile.npwp))}
        {fact("Meta Business ID", mark("meta_business_id", profile.metaBusinessId))}
        {fact("Situs", mark("website", profile.website))}
        {fact("Kebijakan privasi", mark("privacy_url", profile.privacyUrl))}
        {fact("Email dukungan", mark("support_email", profile.supportEmail))}
        {fact("Telepon dukungan", mark("support_phone", formatPhone(profile.supportPhone)))}
        {fact("Status PKP", <>{profile.isPkp ? `PKP sejak ${date(profile.pkpEffectiveFrom)}` : "Non-PKP"}. Diatur di halaman <Link prefetch={false} href={SETTINGS_HREF} className="font-medium text-primary underline underline-offset-2">Pajak & Rekening</Link></>)}
    </FormSection>
  );
  const compliance = (
    <SectionCard id="kepatuhan" title="Bukti kepatuhan" description="Bukti berlaku setelah disetujui Pemilik Platform lain. Data pasien nyata baru bisa dibuka setelah contoh perjanjian pengolahan data disetujui.">
      <EvidenceList items={items} />
    </SectionCard>
  );
  const storage = (
    <FormSection
      id="lokasi"
      title="Lokasi penyimpanan data"
      action={(
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Link prefetch={false} href={tabHref("lokasi", "pendapat")} className={OUTLINE}>Catat Pendapat Hukum</Link>
          <Link prefetch={false} href={tabHref("lokasi", "lokasi")} className={PRIMARY}>Ubah Lokasi</Link>
        </div>
      )}
    >
      {profile.storageLocations.length === 0 && <p className="m-0 text-sm text-muted-foreground">Belum ada lokasi penyimpanan tercatat.</p>}
      {profile.storageLocations.map((loc) => (
        <FormRow key={`${loc.kind}-${loc.provider}-${loc.region}`} label={STORAGE_KIND[loc.kind] ?? loc.kind}>
          <span className="text-sm [overflow-wrap:anywhere]">{`${loc.provider} · ${loc.region} (${COUNTRY[loc.country] ?? loc.country})`}</span>
        </FormRow>
      ))}
      {fact("Pendapat hukum lokasi data", opinion)}
    </FormSection>
  );
  const network = (
    <>
      <IpEnforcementForm on={ipEnforced} count={allowlistCount} />
      <IpAllowlistEditor on={ipEnforced} ranges={allowlist ?? []} />
    </>
  );
  const body = {
    identitas: edit === "profil" ? (
      <ProfileForm
        cancel={tabHref("identitas")}
        values={{
          legal_name: profile.legalName, nib: profile.nib, pse_number: profile.pseNumber, npwp: profile.npwp, meta_business_id: profile.metaBusinessId,
          website: profile.website, privacy_url: profile.privacyUrl, support_email: profile.supportEmail, support_phone: profile.supportPhone,
        }}
        placeholders={profile.placeholderFields}
      />
    ) : identity,
    kepatuhan: compliance,
    lokasi: edit === "lokasi" ? <StorageForm cancel={tabHref("lokasi")} storage={profile.storageLocations} />
      : edit === "pendapat" ? <ResidencyForm cancel={tabHref("lokasi")} /> : storage,
    jaringan: network,
  }[tab];

  const blocked = ["Identitas", "Lokasi Data", "Lainnya"].map((part) => ({ part, items: goLiveBlockers.filter((b) => partOf(b) === part) })).filter((g) => g.items.length > 0);
  // Two separate answers: vendor_go_live_blockers() never looks at the evidence, so its green line must not stand for it.
  const opening = (
    <FormSection id="gerbang" title="Syarat mulai beroperasi" foot={<Link prefetch={false} href="/vendor/onboarding" className={OUTLINE}>Buka Penyiapan</Link>}>
      <FormRow label="Profil dan lokasi data">
        <StatusBadge tone={goLiveBlockers.length === 0 ? "success" : "warning"}>
          {goLiveBlockers.length === 0 ? "Lengkap" : `${goLiveBlockers.length} belum lengkap`}
        </StatusBadge>
      </FormRow>
      {blocked.length > 0 && (
        <div role="group" aria-label="Yang masih menghalangi klinik mulai beroperasi" className="grid min-w-0 gap-4">
          {blocked.map((g) => (
            <div key={g.part} className="grid min-w-0 gap-1.5">
              <h3 className="m-0 text-xs font-medium text-muted-foreground">{g.part}</h3>
              <ul className="m-0 grid min-w-0 list-disc gap-1 pl-5 text-sm marker:text-warning">
                {g.items.map((b) => <li key={b} className="[overflow-wrap:anywhere]">{blocker(b)}</li>)}
              </ul>
            </div>
          ))}
        </div>
      )}
      <FormRow label="Bukti kepatuhan">
        <StatusBadge tone={items.length > 0 && approved === items.length ? "success" : "warning"}>{`${approved} dari ${items.length} disetujui`}</StatusBadge>
      </FormRow>
    </FormSection>
  );

  return shell(
    <div className={PAGE}>
      {head}
      {done && <Notice tone="success">{done}</Notice>}
      <LinkTabs as="nav" label="Bagian profil perusahaan" items={TABS.map((x) => ({ label: x.label, href: tabHref(x.key), active: x.key === tab }))} />
      <FormColumns side={opening}>{body}</FormColumns>
    </div>,
  );
}
