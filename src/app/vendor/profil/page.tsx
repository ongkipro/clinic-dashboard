// Konsol Vendor › Profil Vendor (UX-34, 19 §3; T-129 + HYG-024). Platform owner only; reads canonical vendor_profile + T-120 vendor_go_live_blockers().
// One label/value row per field (the flowing list put each value beside the next field's label at 390 px and 200 % text), Indonesian
// labels for the stored codes, Indonesian dates.
// HYG-AUDIT-2: G-28 Ubah Profil and the residency opinion (UX-34, PR-55, H-02d) and A-19 Kepatuhan Vendor (PR-97 vendor-level
// evidence: submit, approve by another platform owner, revoke) through the console's JSON routes (profile-forms.tsx).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { StatusBadge } from "../../../components/ui/status-badge";
import { blockerLabel } from "../../../modules/vendor/checklist/labels";
import { readVendorProfile } from "../../../modules/vendor/console/console";
import { consoleGate, vendorPool } from "../_lib/server";
import { ConsoleShell, mayOpen, PermissionState, RefusedScreen, tenantParam } from "../_lib/shell";
import { EvidenceRow, IpAllowlistEditor, IpEnforcementForm, ProfileForm, ResidencyForm } from "./profile-forms";
import s from "../_lib/console.module.css";

export const metadata: Metadata = { title: "Profil Vendor" };

const HREF = "/vendor/profil";
const TITLE = "Profil Vendor";
const LEAD = "Badan usaha, NIB, PSE, NPWP, lokasi data, pendapat hukum, dan gerbang go-live produksi.";

// vendor_profile.storage_locations[].kind (the five kinds vendor_go_live_blockers() requires).
const STORAGE_KIND: Record<string, string> = {
  database: "Basis data",
  object_storage: "Penyimpanan berkas",
  backups: "Cadangan",
  logs: "Log",
  error_tracking: "Pelacakan error",
};
const OUTCOME: Record<string, string> = { positive: "Positif", negative: "Negatif", inconclusive: "Tidak tegas" };
const COUNTRY: Record<string, string> = { ID: "Indonesia" };
// A calendar date (YYYY-MM-DD): "1 Desember 2026".
const DATE = new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: "UTC" });
const date = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? DATE.format(new Date(`${v.slice(0, 10)}T00:00:00Z`)) : "—");
// "+6281100000999" → "+62 811-0000-0999" (display only; any other shape is shown as stored).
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

const phone = (v: string) => v.replace(/^\+62(\d{3})(\d{4})(\d{3,5})$/, "+62 $1-$2-$3");

export default async function ProfilPage({ searchParams }: { searchParams: Promise<{ tenant?: string | string[]; ok?: string | string[] }> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const shell = (body: React.ReactNode) => <ConsoleShell user={gate.user} current={HREF}>{body}</ConsoleShell>;
  if (!mayOpen(gate.user.roles, HREF)) return shell(<PermissionState title={TITLE} href={HREF} />);
  const sp = await searchParams;
  if (tenantParam(sp.tenant).kind === "invalid") notFound();
  // HYG-AUDIT-50: the notice after a write's reload (a fixed code, never text from the URL).
  const okKey = String(sp.ok);
  const done = Object.hasOwn(PROFILE_DONE, okKey) ? PROFILE_DONE[okKey] : undefined;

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
    if (res.reason === "role_not_held") return shell(<PermissionState title={TITLE} href={HREF} />);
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

  return shell(
    <div className={`${s.page} ${s.capped}`}>
      {head}
      {done && <p className={s.notice} role="status">{done}</p>}
      <section className={s.section} aria-labelledby="identitas">
        <h2 id="identitas" className={s.sectionTitle}>Identitas</h2>
        <dl className={s.facts}>
          {fact("Badan usaha", mark("legal_name", profile.legalName))}
          {fact("NIB", mark("nib", profile.nib))}
          {fact("PSE", mark("pse_number", profile.pseNumber))}
          {fact("NPWP", mark("npwp", profile.npwp))}
          {fact("Meta Business ID", mark("meta_business_id", profile.metaBusinessId))}
          {fact("Situs", mark("website", profile.website))}
          {fact("Kebijakan privasi", mark("privacy_url", profile.privacyUrl))}
          {fact("Email dukungan", mark("support_email", profile.supportEmail))}
          {fact("Telepon dukungan", mark("support_phone", phone(profile.supportPhone)))}
          {fact("Status PKP", profile.isPkp ? `PKP sejak ${date(profile.pkpEffectiveFrom)}` : "Non-PKP")}
          {fact("Pendapat hukum residensi", opinion)}
        </dl>
      </section>
      <section className={s.section} aria-labelledby="lokasi">
        <h2 id="lokasi" className={s.sectionTitle}>Lokasi Penyimpanan Data</h2>
        {profile.storageLocations.length === 0 ? (
          <div className={s.box} role="status">
            <p className={s.boxMuted}>Belum ada lokasi penyimpanan tercatat.</p>
          </div>
        ) : (
          <dl className={s.facts}>
            {profile.storageLocations.map((loc) => (
              <div key={`${loc.kind}-${loc.provider}-${loc.region}`}>
                <dt title={loc.kind}>{STORAGE_KIND[loc.kind] ?? loc.kind}</dt>
                <dd>{`${loc.provider} · ${loc.region} (${COUNTRY[loc.country] ?? loc.country})`}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>
      <section className={s.section} aria-labelledby="gerbang">
        <div className={s.titleRow}>
          <h2 id="gerbang" className={s.sectionTitle}>Gerbang go-live produksi</h2>
          <StatusBadge tone={goLiveBlockers.length === 0 ? "success" : "warning"}>
            {goLiveBlockers.length === 0 ? "Terpenuhi" : `${goLiveBlockers.length} penghalang`}
          </StatusBadge>
        </div>
        <div className={s.box} role="status">
          {goLiveBlockers.length > 0 ? (
            <ul className={s.facts} aria-label="Yang masih menghalangi go-live produksi">
              {goLiveBlockers.map((b) => (
                <li key={b} className={s.blockerRow} title={b}>
                  {blockerLabel(`vendor:${b}`)}
                </li>
              ))}
            </ul>
          ) : (
            <p className={s.boxMuted}>Seluruh prasyarat profil vendor dan residensi terpenuhi.</p>
          )}
          <Link prefetch={false} href="/vendor/onboarding" className={s.plain}>
            Buka Onboarding
          </Link>
        </div>
      </section>
      <section className={s.section} aria-labelledby="kepatuhan">
        <h2 id="kepatuhan" className={s.sectionTitle}>Kepatuhan Vendor</h2>
        <p className={s.help}>
          Bukti tingkat vendor (PSE, pendapat hukum lokasi data, registrasi SATUSEHAT, Meta, templat perjanjian pengolahan data). Bukti yang diajukan
          berlaku setelah disetujui Pemilik Platform lain. Data pasien nyata baru bisa dibuka setelah templat perjanjian pengolahan data disetujui.
        </p>
        <ul className={s.cardsAlways} aria-label="Bukti kepatuhan vendor">
          {evidence.map((e) => (
            <EvidenceRow key={e.obligation} e={e} />
          ))}
        </ul>
      </section>
      <section className={s.section}>
        <ProfileForm
          values={{
            legal_name: profile.legalName, nib: profile.nib, pse_number: profile.pseNumber, npwp: profile.npwp, meta_business_id: profile.metaBusinessId,
            website: profile.website, privacy_url: profile.privacyUrl, support_email: profile.supportEmail, support_phone: profile.supportPhone,
          }}
          placeholders={profile.placeholderFields}
          storage={profile.storageLocations}
        />
      </section>
      <section className={s.section}>
        <ResidencyForm />
      </section>
      <section className={s.section}>
        <IpEnforcementForm on={ipEnforced} count={allowlistCount} />
        <IpAllowlistEditor on={ipEnforced} ranges={allowlist ?? []} />
      </section>
    </div>,
  );
}
