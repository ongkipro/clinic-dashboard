// Profil Pasien (UX-29, PR-49, T-040; 19:76): inset grouped sections for the acting role. Identity,
// guardians and consents for every identity reader; clinical sections (Rekam Medis, Foto & Dokumen,
// Resep) for clinical roles only, never for the cashier or other non-clinical roles (scenario PR-49).
// The identity number is never shown (no masked column yet, DEC-056). The visit, package and clinical sections are not shown on the
// profile yet (C-06, R3): each says where that data lives today, with a link for the roles that may open it, never "setelah fitur … aktif".
// Ubah Data (patient_update, revisioned) sits under Ringkasan for its editors; Salinan Rekam Medis is its own section for the
// copy roles (HYG-AUDIT-22, 17:235).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { DetailPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { editSnapshot, PATIENT_EDITORS } from "../../../../modules/patients/patients";
import type { SectionId } from "../../../../modules/patients/profile";
import { READERS as KASIR_READERS } from "../../kasir/labels";
import { WRITERS as BOOKERS } from "../../jadwal/data";
import { INBOX_READERS } from "../../pesan/data";
import { loadPatientProfile } from "./data";
import { EditPatient, GrantConsent, RecordCopy, WithdrawConsent } from "./forms";
import { CHANNEL, EDUCATION, IDENTITY, MARITAL, PURPOSE, RELATION, RELIGION, SEX } from "./labels";

export const metadata: Metadata = { title: "Profil Pasien — Clinic Dashboard" };
const muted = "m-0 text-sm text-muted-foreground";
const tint = "inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]";
const day = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
// lazy: the profile carries no branch zone; Jakarta clock labelled WIB (upgrade: the registered branch's timezone from data.ts).
const at = (d: string) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(d))} WIB`;
// "+6281100002009" → "+62 811-0000-2009" (display only).
const grouped = (p: string) => {
  const m = /^\+62(\d{3})(\d{4})(\d{1,5})$/.exec(p);
  return m ? `+62 ${m[1]}-${m[2]}-${m[3]}` : p;
};
// Where the record behind each section lives today, per role (the section ids are already the role projection, profile.ts).
const DOCTOR_DESK = ["doctor", "facility_head", "records_officer"];
// Salinan Rekam Medis (PR-49): the roles record_copy_actor admits (0158, 07 clinical-content rule); the database decides again.
const RECORD_COPIERS = ["doctor", "records_officer", "facility_head"];

// The container query sits on the wrapper, the grid query on the inner <dl> (an element cannot query its own size): the label column
// turns on at 30 rem of card width, as /pasien/gabung does.
function Facts({ rows }: { rows: [string, string][] }) {
  return (
    <div className="@container min-w-0">
      <dl className="m-0 grid min-w-0 grid-cols-1 gap-x-4 gap-y-1 @[30rem]:grid-cols-[minmax(0,11rem)_minmax(0,1fr)] @[30rem]:gap-y-2">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-[var(--label-2)]">{k}</dt>
            <dd className="m-0 min-w-0 [overflow-wrap:anywhere]">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
function Elsewhere({ text, href, label }: { text: string; href?: string; label?: string }) {
  return (
    <div className="grid min-w-0 gap-1">
      <p className={muted}>{text}</p>
      {href && label && <Link href={href} className={`${tint} justify-self-start`}>{label}</Link>}
    </div>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadPatientProfile(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") {
    return (
      <main className="mx-auto grid w-full max-w-[1200px] min-w-0 gap-5">
        <PageTitle title="Profil Pasien" />
        <PermissionState object="profil pasien" />
      </main>
    );
  }
  if (d.kind === "not-found") notFound();
  const { patient: p, consents, sections, canRecordConsent } = d.profile;
  const role = d.ctx.r;
  const active = consents.filter((c) => c.withdrawnAt === null).map((c) => c.purpose);
  const content: Record<SectionId, { label: string; node: React.ReactNode }> = {
    ringkasan: {
      label: "Ringkasan",
      node: (
        <div className="grid min-w-0 gap-4">
        <Facts rows={[
          ["No. RM", p.mrn], ["Tanggal lahir", `${day(p.birthDate)} (${d.age} tahun)`], ["Jenis kelamin", SEX[p.sex] ?? p.sex],
          ["Identitas", p.identityType === "newborn_via_guardian" ? "Belum punya nomor identitas (lewat wali)" : `${IDENTITY[p.identityType] ?? p.identityType} tercatat`],
          ["No. HP", p.phone ? grouped(p.phone) : "—"], ["Alamat", p.address ?? "—"], ["Agama", RELIGION[p.religion] ?? p.religion], ["Pekerjaan", p.occupation],
          ["Pendidikan", EDUCATION[p.education] ?? p.education], ["Status perkawinan", MARITAL[p.maritalStatus] ?? p.maritalStatus],
          ["Cabang pendaftaran", d.branchName], ["Terdaftar", at(p.createdAt)],
        ]} />
        {(PATIENT_EDITORS as readonly string[]).includes(role) && <EditPatient ctx={d.ctx} patient={p.id} before={editSnapshot(p)} />}
        </div>
      ),
    },
    wali: {
      label: "Wali",
      node: p.guardians.length === 0
        ? <p className={muted}>Tidak ada wali tercatat.</p>
        : (
          <ul className="m-0 grid list-none gap-2 p-0">
            {p.guardians.map((g, i) => (
              <li key={i} className="grid gap-0.5">
                <span className="font-semibold [overflow-wrap:anywhere]">{g.name}</span>
                <span className={muted}>{RELATION[g.relation] ?? g.relation}{g.phone ? ` · ${g.phone}` : ""}</span>
              </li>
            ))}
          </ul>
        ),
    },
    persetujuan: {
      label: "Persetujuan",
      node: (
        <div className="grid min-w-0 gap-4">
          {consents.length === 0 ? <p className={muted}>Belum ada persetujuan tercatat.</p> : (
            <ul className="m-0 grid list-none gap-0 p-0">
              {consents.map((c) => (
                <li key={c.id} className="grid min-w-0 gap-1 border-b border-[var(--separator)] py-3 first:pt-0 last:border-b-0 last:pb-0 [border-bottom-width:0.5px]">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="font-semibold">{PURPOSE[c.purpose] ?? c.purpose}</span>
                    {c.withdrawnAt === null ? <StatusBadge tone="success">Aktif</StatusBadge> : <StatusBadge tone="neutral">Ditarik</StatusBadge>}
                  </div>
                  <span className={muted}>
                    Disetujui {at(c.grantedAt)} · {CHANNEL[c.grantChannel] ?? c.grantChannel} · teks versi {c.textVersion}
                    {c.withdrawnAt ? ` · ditarik ${at(c.withdrawnAt)} (${CHANNEL[c.withdrawChannel ?? ""] ?? c.withdrawChannel})` : ""}
                  </span>
                  {canRecordConsent && c.withdrawnAt === null && c.purpose !== "care_notice" && (
                    <WithdrawConsent ctx={d.ctx} patient={p.id} consent={c.id} label={PURPOSE[c.purpose] ?? c.purpose} />
                  )}
                </li>
              ))}
            </ul>
          )}
          {canRecordConsent && <GrantConsent ctx={d.ctx} patient={p.id} texts={d.texts} active={active} />}
          <p className={muted}>Persetujuan tindakan dicatat di Persetujuan Tindakan saat kunjungan.</p>
        </div>
      ),
    },
    kunjungan: { label: "Kunjungan", node: <Elsewhere text="Riwayat kunjungan belum ditampilkan di profil. Kunjungan hari ini ada di papan Hari Ini dan Antrean."
      {...(["owner", "admin_pusat", "manager", "fo_cashier"].includes(role) ? { href: "/hari-ini", label: "Buka Hari Ini" } : {})} /> },
    "paket-saldo": { label: "Paket & Saldo", node: <Elsewhere text="Paket, saldo dan piutang belum ditampilkan di profil. Lihat di Kasir › Paket & Saldo."
      {...(KASIR_READERS.has(role) ? { href: `/kasir/paket-saldo/${p.id}`, label: "Buka Paket & Saldo" } : {})} /> },
    "rekam-medis": { label: "Rekam Medis", node: <Elsewhere text="Rekam medis belum ditampilkan di profil. Rekam medis kunjungan dibuka dari Antrean Dokter."
      {...(DOCTOR_DESK.includes(role) ? { href: "/pemeriksaan", label: "Buka Antrean Dokter" } : {})} /> },
    foto: { label: "Foto & Dokumen", node: <Elsewhere text="Foto klinis belum dapat disimpan: pengambilan foto aktif bersama penyimpanan foto klinis yang aman." /> },
    resep: { label: "Resep", node: <Elsewhere text="Resep belum ditampilkan di profil. Resep kunjungan ada di lembar pemeriksaan dan di Apotek."
      {...(role === "pharmacist" ? { href: "/apotek/siapkan", label: "Buka Apotek" } : DOCTOR_DESK.includes(role) ? { href: "/pemeriksaan", label: "Buka Antrean Dokter" } : {})} /> },
  };
  // NAV-5 related records and the one prominent action (Buat Janji, 19:76 "aksi cepat") for the roles that may use each target.
  const related = [
    ...(INBOX_READERS.has(role) ? [{ label: "Pesan WhatsApp", href: "/pesan" }] : []),
    ...(KASIR_READERS.has(role) ? [{ label: "Paket & Saldo di Kasir", href: `/kasir/paket-saldo/${p.id}` }] : []),
  ];
  return (
    <DetailPage
      title={p.fullName}
      subtitle={`${p.mrn} · ${d.age} tahun · ${SEX[p.sex] ?? p.sex}`}
      primaryAction={BOOKERS.includes(role) ? { label: "Buat Janji", href: `/jadwal?pasien=${p.id}` } : undefined}
      related={related}
      sections={[
        ...sections.map((s) => ({ id: s, label: content[s].label, content: content[s].node })),
        ...(RECORD_COPIERS.includes(role) ? [{ id: "salinan", label: "Salinan Rekam Medis", content: <RecordCopy ctx={d.ctx} patient={p.id} /> }] : []),
      ]}
    />
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<main className="mx-auto grid w-full max-w-[1200px] min-w-0 gap-5"><PageTitle title="Profil Pasien" /><LoadingList label="Memuat profil pasien" /></main>}>
      <Body params={params} />
    </Suspense>
  );
}
