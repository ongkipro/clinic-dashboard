// Konsol Vendor › Profil Vendor (UX-34, 19 §3; T-129 + HYG-024). Platform owner only; reads canonical vendor_profile + T-120 vendor_go_live_blockers().
// One label/value row per field (the flowing list put each value beside the next field's label at 390 px and 200 % text), Indonesian
// labels for the stored codes, Indonesian dates.
// HYG-AUDIT-2: G-28 Ubah Profil and the residency opinion (UX-34, PR-55, H-02d) and A-19 Kepatuhan Vendor (PR-97 vendor-level
// evidence: submit, approve by another platform owner, revoke) through the console's JSON routes (profile-forms.tsx).
// Four tabs (?bagian=): facts first; ?ubah= opens one form of that tab in place of its facts.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PintuKhususScene } from "../../../components/art/scenes";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { StatusBadge } from "../../../components/ui/status-badge";
import { formatPhone } from "../../../lib/phone";
import { blockerLabel } from "../../../modules/vendor/checklist/labels";
import { readVendorProfile } from "../../../modules/vendor/console/console";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, ListEmpty, mayOpen, PermissionState, RefusedScreen, tenantParam } from "../_lib/shell";
import { EvidenceList, IpAllowlistEditor, IpEnforcementForm, ProfileForm, ResidencyForm, StorageForm } from "./profile-forms";
import { SETTINGS_HREF } from "../tagihan/pengaturan/labels";
import s from "../_lib/console.module.css";

export const metadata: Metadata = { title: "Profil Vendor" };

const HREF = "/vendor/profil";
const TITLE = "Profil Vendor";
const LEAD = "Badan usaha, NIB, PSE, NPWP, lokasi data, pendapat hukum, dan syarat mulai beroperasi.";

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
  vendor_staff_maker_checker: "Tim Vendor belum punya Pemilik Platform dan Keuangan Vendor yang aktif dengan autentikator (dua orang berbeda)",
};
const blocker = (b: string) => {
  const [kind, key = ""] = b.split(":");
  if (kind === "placeholder" && FIELD[key]) return `${FIELD[key]} masih contoh`;
  if (kind === "storage_undeclared" && STORAGE_KIND[key]) return `Lokasi ${STORAGE_KIND[key].toLowerCase()} belum diisi`;
  return BLOCKER[b] ?? blockerLabel(`vendor:${b}`);
};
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
const date = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? DATE.format(new Date(`${v.slice(0, 10)}T00:00:00Z`)) : "—");
// HYG-AUDIT-50: the notice each profile-forms.tsx write leads to, shown after its reload (a notice set before reloading was never seen).
const PROFILE_DONE: Record<string, string> = {
  profil: "Profil vendor tersimpan.",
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
    <div className={s.head}>
      <h1 className={s.title}>{TITLE}</h1>
      <p className={s.lead}>{LEAD}</p>
    </div>
  );
  if (!res.ok) {
    if (res.reason === "role_not_held") return denied();
    return shell(
      <div className={s.page}>
        {head}
        <div className={s.box} role="alert" data-state="error">
          <p className={s.boxText}>Profil vendor belum dapat dimuat.</p>
          <Link prefetch={false} href={HREF} className={s.plain}>
            Coba Lagi
          </Link>
        </div>
      </div>,
    );
  }

  const { profile, goLiveBlockers, evidence, ipEnforced, allowlistCount, allowlist } = res.data;
  const placeholders = new Set(profile.placeholderFields);
  const mark = (field: string, value: string) => (placeholders.has(field) ? `${value} (contoh, belum diisi)` : value);
  // vendor_go_live_blockers(): the residency opinion is needed only when a storage location is outside Indonesia.
  const allInIndonesia = profile.storageLocations.length > 0 && profile.storageLocations.every((l) => l.country === "ID");
  const opinion = profile.residencyOpinionOutcome
    ? `${OUTCOME[profile.residencyOpinionOutcome] ?? profile.residencyOpinionOutcome} · ${date(profile.residencyOpinionDate)} · ${profile.residencyOpinionRef ?? "—"}`
    : allInIndonesia
      ? "Tidak diperlukan (semua data di Indonesia)"
      : "Belum ditetapkan";
  const fact = (label: string, value: React.ReactNode) => (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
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
    <section className={s.section} aria-labelledby="identitas">
      <div className={s.sectionHead}>
        <h2 id="identitas" className={s.sectionTitle}>Identitas</h2>
        <Link prefetch={false} href={tabHref("identitas", "profil")} className={s.primary}>
          Ubah Profil
        </Link>
      </div>
      <dl className={s.facts}>
        {fact("Badan usaha", mark("legal_name", profile.legalName))}
        {fact("NIB", mark("nib", profile.nib))}
        {fact("PSE", mark("pse_number", profile.pseNumber))}
        {fact("NPWP", mark("npwp", profile.npwp))}
        {fact("Meta Business ID", mark("meta_business_id", profile.metaBusinessId))}
        {fact("Situs", mark("website", profile.website))}
        {fact("Kebijakan privasi", mark("privacy_url", profile.privacyUrl))}
        {fact("Email dukungan", mark("support_email", profile.supportEmail))}
        {fact("Telepon dukungan", mark("support_phone", formatPhone(profile.supportPhone)))}
        {fact("Status PKP", <>{profile.isPkp ? `PKP sejak ${date(profile.pkpEffectiveFrom)}` : "Non-PKP"}. Diatur di <Link prefetch={false} href={SETTINGS_HREF} className={s.inlineLink}>Pajak & Rekening</Link></>)}
      </dl>
    </section>
  );
  const compliance = (
    <section className={s.section} aria-labelledby="kepatuhan">
      <h2 id="kepatuhan" className={s.sectionTitle}>Kepatuhan Vendor</h2>
      <p className={s.boxMuted}>
        Bukti berlaku setelah disetujui Pemilik Platform lain. Data pasien nyata baru bisa dibuka setelah templat perjanjian pengolahan data disetujui.
      </p>
      <EvidenceList items={items} />
    </section>
  );
  const storage = (
    <section className={s.section} aria-labelledby="lokasi">
      <div className={s.sectionHead}>
        <h2 id="lokasi" className={s.sectionTitle}>Lokasi Penyimpanan Data</h2>
        <div className={s.actions}>
          <Link prefetch={false} href={tabHref("lokasi", "pendapat")} className={s.plain}>
            Catat Pendapat Hukum
          </Link>
          <Link prefetch={false} href={tabHref("lokasi", "lokasi")} className={s.primary}>
            Ubah Lokasi
          </Link>
        </div>
      </div>
      {profile.storageLocations.length === 0 && <ListEmpty title="Belum ada lokasi penyimpanan tercatat." />}
      <dl className={s.facts}>
        {profile.storageLocations.map((loc) => (
          <div key={`${loc.kind}-${loc.provider}-${loc.region}`}>
            <dt>{STORAGE_KIND[loc.kind] ?? loc.kind}</dt>
            <dd>{`${loc.provider} · ${loc.region} (${COUNTRY[loc.country] ?? loc.country})`}</dd>
          </div>
        ))}
        {fact("Pendapat hukum lokasi data", opinion)}
      </dl>
    </section>
  );
  const network = (
    <div className={s.stack}>
      <IpEnforcementForm on={ipEnforced} count={allowlistCount} />
      <IpAllowlistEditor on={ipEnforced} ranges={allowlist ?? []} />
    </div>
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

  return shell(
    <div className={s.page}>
      {head}
      {done && <p className={s.notice} role="status">{done}</p>}
      <LinkTabs as="nav" label="Bagian Profil Vendor" items={TABS.map((x) => ({ label: x.label, href: tabHref(x.key), active: x.key === tab }))} />
      <div className={s.columns}>
      <div className={s.stack}>{body}</div>
      <div className={s.side}>
      <section className={s.section} aria-labelledby="gerbang">
        <div className={s.sectionHead}>
          <h2 id="gerbang" className={s.sectionTitle}>Syarat Mulai Beroperasi</h2>
          <Link prefetch={false} href="/vendor/onboarding" className={s.plain}>
            Buka Onboarding
          </Link>
        </div>
        {/* Two separate answers: vendor_go_live_blockers() never looks at the evidence, so its green line must not stand for it. */}
        <dl className={s.facts}>
          {fact("Profil dan lokasi data", (
            <StatusBadge tone={goLiveBlockers.length === 0 ? "success" : "warning"}>
              {goLiveBlockers.length === 0 ? "Lengkap" : `${goLiveBlockers.length} belum lengkap`}
            </StatusBadge>
          ))}
          {fact("Bukti kepatuhan", (
            <StatusBadge tone={items.length > 0 && approved === items.length ? "success" : "warning"}>{`${approved} dari ${items.length} disetujui`}</StatusBadge>
          ))}
        </dl>
        {goLiveBlockers.length > 0 && (
          <ul className={s.facts} aria-label="Yang masih menghalangi klinik mulai beroperasi">
            {goLiveBlockers.map((b) => (
              <li key={b} className={s.blockerRow}>
                {blocker(b)}
              </li>
            ))}
          </ul>
        )}
      </section>
      </div>
      </div>
    </div>,
  );
}
