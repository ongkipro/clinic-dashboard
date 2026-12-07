// Profil Pasien (UX-29, PR-49, T-040; 19:76): inset grouped sections for the acting role. Identity,
// guardians and consents for every identity reader; clinical sections (Rekam Medis, Foto & Dokumen,
// Resep) for clinical roles only, never for the cashier or other non-clinical roles (scenario PR-49).
// The identity number is never shown (no masked column yet, DEC-056). HYG-AUDIT-34 (NEEDS-REVIEW #3): Kunjungan, Rekam Medis, Resep,
// Paket & Saldo, Tagihan and Komunikasi show real rows from the readers in tabs.ts, each only for the roles its reader admits; every
// other role gets a truthful line instead. Every tab covers the merge cluster (survivor + active duplicates, PR-85). Contact data
// (phone, address, guardian phone) is masked for the ◐ identity roles (DEC-138 (7)).
// Foto & Dokumen (HYG-AUDIT-43): the photos by angle across visits with Bandingkan, documents as download links (_media/panel.tsx).
// Ubah Data (patient_update, revisioned) sits under Ringkasan for its editors; Salinan Rekam Medis is its own section for the
// copy roles (HYG-AUDIT-22, 17:235). BC Pendamping (HYG-AUDIT-44) is its own section for the manager of the active branch.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { DetailPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { editSnapshot, NIK_COMPLETABLE, NIK_CORRECTORS, PATIENT_EDITORS } from "../../../../modules/patients/patients";
import type { SectionId } from "../../../../modules/patients/profile";
import { READERS as KASIR_READERS, rp } from "../../kasir/labels";
import { WRITERS as BOOKERS } from "../../jadwal/data";
import { INBOX_READERS } from "../../pesan/data";
import { MediaPanel } from "../../pemeriksaan/_media/panel";
import { loadPatientProfile } from "./data";
import { CorrectNik, EditPatient, GrantConsent, GuidingReplace, RecordCopy, WithdrawConsent } from "./forms";
import { CHANNEL, EDUCATION, IDENTITY, MARITAL, NO_NUMBER, PURPOSE, RELATION, RELIGION, SEX } from "./labels";
import { contactView, MONEY_READERS, type Tab, type Tabs } from "./tabs";
import type { GuidingManage } from "../../../../modules/commission/commission";
import type { RenderedContext } from "../../../../modules/org/context/context";

export const metadata: Metadata = { title: "Profil Pasien — Clinic Dashboard" };
const muted = "m-0 text-sm text-muted-foreground";
const tint = "inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]";
const day = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
// lazy: the profile carries no branch zone; Jakarta clock labelled WIB (upgrade: the registered branch's timezone from data.ts).
const at = (d: string) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(d))} WIB`;
// Salinan Rekam Medis (PR-49): the roles record_copy_actor admits (0158, 07 clinical-content rule); the database decides again.
const RECORD_COPIERS = ["doctor", "records_officer", "facility_head"];
const row = "grid min-w-0 gap-1 border-b border-[var(--separator)] py-3 first:pt-0 last:border-b-0 last:pb-0 [border-bottom-width:0.5px]";
const list = "m-0 grid list-none gap-0 p-0";
const VISIT_KIND: Record<string, string> = { booked: "Booking", walk_in: "Datang langsung" };
const CONVERSATION: Record<string, string> = { open: "Terbuka", closed: "Selesai" };

// One tab body: "none" = the role has no reader for it (07), "unavailable" = the reader refused now (no active branch, suspended).
function TabBody<T>({ tab, none, unavailable, children }: { tab: Tab<T>; none: string; unavailable: string; children: (d: T) => React.ReactNode }) {
  if (tab.kind === "none") return <p className={muted}>{none}</p>;
  if (tab.kind === "unavailable") return <p className={muted}>{unavailable}</p>;
  return <>{children(tab.data)}</>;
}
const NO_BRANCH = "Tidak dapat dimuat sekarang. Pastikan cabang aktif sudah dipilih di Saya › Ganti Cabang.";

function Visits({ tab }: { tab: Tabs["visits"] }) {
  return (
    <TabBody tab={tab} unavailable={NO_BRANCH}
      none="Riwayat kunjungan tidak ditampilkan untuk peran Anda. Kunjungan dengan rekam medis tercantum di bagian Rekam Medis.">
      {(rows) => rows.length === 0 ? <p className={muted}>Belum ada kunjungan di cabang yang dapat Anda lihat.</p> : (
        <ul aria-label="Riwayat kunjungan" className={list}>
          {rows.map((v) => (
            <li key={v.id} className={row}>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="font-semibold">{at(v.checkedInAt)}</span>
                {v.closed ? <StatusBadge tone="neutral">Selesai</StatusBadge> : <StatusBadge tone="warning">Berjalan</StatusBadge>}
              </div>
              <span className={muted}>{`${v.branch} · ${VISIT_KIND[v.kind] ?? v.kind}`}</span>
            </li>
          ))}
        </ul>
      )}
    </TabBody>
  );
}

function Records({ tab }: { tab: Tabs["records"] }) {
  return (
    <TabBody tab={tab} unavailable={NO_BRANCH}
      none="Isi rekam medis hanya dibuka oleh dokter, penanggung jawab klinik dan petugas rekam medis. Rencana tindakan kunjungan yang ditugaskan ada di Ruang Tindakan.">
      {(rows) => rows.length === 0 ? <p className={muted}>Belum ada rekam medis di cabang yang dapat Anda lihat.</p> : (
        <div className="grid min-w-0 gap-3">
          <ul aria-label="Rekam medis" className={list}>
            {rows.map((r) => (
              <li key={r.id} className={row}>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="font-semibold">{at(r.at)}</span>
                  {r.state === "signed" ? <StatusBadge tone="success">Ditandatangani</StatusBadge> : <StatusBadge tone="neutral">Draf</StatusBadge>}
                </div>
                <span className={muted}>{r.branch}</span>
                {r.summary && (
                  <Facts rows={[
                    ["Asesmen", r.summary.assessment ?? "—"], ["ICD-10", r.summary.icd10.length ? r.summary.icd10.join(", ") : "—"], ["Rencana", r.summary.plan ?? "—"],
                    ...r.summary.addenda.map((a, i): [string, string] => [`Adendum ${i + 1}`, a]),
                  ]} />
                )}
                {r.activeBranch && <Link href={`/pemeriksaan/${r.visitId}`} className={`${tint} justify-self-start`}>Buka Lembar Pemeriksaan</Link>}
              </li>
            ))}
          </ul>
          <p className={muted}>Ringkasan dibuka untuk tiga rekam tertanda terbaru di cabang aktif; setiap pembukaan tercatat di log audit. Rekam di cabang lain dibuka dari cabang tersebut.</p>
        </div>
      )}
    </TabBody>
  );
}

function Prescriptions({ tab }: { tab: Tabs["prescriptions"] }) {
  return (
    <TabBody tab={tab} unavailable={NO_BRANCH} none="Resep hanya dibuka oleh apoteker, dokter, penanggung jawab klinik dan petugas rekam medis.">
      {(rows) => rows.length === 0 ? <p className={muted}>Belum ada resep tertanda di cabang yang dapat Anda lihat. Draf resep ada di lembar pemeriksaan.</p> : (
        <div className="grid min-w-0 gap-3">
          <ul aria-label="Resep" className={list}>
            {rows.map((r) => (
              <li key={r.id} className={row}>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="font-semibold">{at(r.at)}</span>
                  {r.state === "signed" ? <StatusBadge tone="success">Ditandatangani</StatusBadge> : <StatusBadge tone="neutral">Draf</StatusBadge>}
                </div>
                <span className={muted}>{r.branch}</span>
                {r.items && (r.items.length === 0 ? <span className={muted}>Belum ada obat.</span> : (
                  <ul className="m-0 grid list-none gap-0.5 p-0">
                    {r.items.map((i, n) => <li key={n} className="[overflow-wrap:anywhere]">{`${i.name} · ${i.quantity} · ${i.signa}`}</li>)}
                  </ul>
                ))}
              </li>
            ))}
          </ul>
          <p className={muted}>Isi resep dibuka untuk tiga resep tertanda terbaru di cabang aktif; setiap pembukaan tercatat di log audit.</p>
        </div>
      )}
    </TabBody>
  );
}

function Packages({ tab, patient }: { tab: Tabs["packages"]; patient: string }) {
  return (
    <TabBody tab={tab} unavailable={NO_BRANCH}
      none="Paket dan saldo dibaca oleh pemilik, manajer, kasir dan keuangan. Tanyakan sisa sesi ke kasir.">
      {(p) => {
        const active = p.packages.filter((x) => x.state === "active");
        return (
          <div className="grid min-w-0 gap-3">
            <Facts rows={[["Saldo", rp(p.balance)], ["Paket aktif", `${active.length} paket`], ...(p.shared_packages.length ? [["Paket dibagi ke pasien ini", `${p.shared_packages.length} paket`] as [string, string]] : [])]} />
            {active.length === 0 ? <p className={muted}>Belum ada paket aktif.</p> : (
              <ul aria-label="Paket aktif" className={list}>
                {active.map((x) => (
                  <li key={x.id} className={row}>
                    <span className="font-semibold [overflow-wrap:anywhere]">{x.name}</span>
                    <span className={`${muted} tabular-nums`}>
                      {`Sisa ${x.sessions.filter((s) => s.state === "available").length} dari ${x.sessions.length} sesi · ${x.paid >= x.price ? `Lunas ${rp(x.price)}` : `dibayar ${rp(x.paid)} dari ${rp(x.price)}`} · berlaku s.d. ${day(x.validity_end)}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Link href={`/kasir/paket-saldo/${patient}`} className={`${tint} justify-self-start`}>Buka Paket & Saldo di Kasir</Link>
          </div>
        );
      }}
    </TabBody>
  );
}

function Invoices({ tab }: { tab: Tabs["invoices"] }) {
  return (
    <TabBody tab={tab} none="" unavailable={NO_BRANCH}>
      {(d) => (
        <div className="grid min-w-0 gap-3">
          {d.rows.length === 0
            ? <p className={muted}>{d.scope === "tenant" ? "Belum ada tagihan terbit untuk pasien ini." : "Tidak ada tagihan belum lunas di cabang aktif."}</p>
            : (
              <ul aria-label="Tagihan" className={list}>
                {d.rows.map((x) => (
                  <li key={x.id} className={row}>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <Link href={`/kasir/${x.id}`} className={tint}>{x.number ?? "Tagihan"}</Link>
                      {x.state === "void" ? <StatusBadge tone="neutral">Dibatalkan</StatusBadge>
                        : x.outstanding === null ? null : x.outstanding > 0 ? <StatusBadge tone="warning">Belum lunas</StatusBadge> : <StatusBadge tone="success">Lunas</StatusBadge>}
                    </div>
                    <span className={`${muted} tabular-nums`}>
                      {`${at(x.at)} · ${x.branch} · total ${rp(x.total)}${x.outstanding !== null && x.outstanding > 0 ? ` · sisa ${rp(x.outstanding)}` : ""}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          {d.scope === "branch" && <p className={muted}>Riwayat tagihan lengkap dibaca pemilik dan keuangan; di sini tagihan belum lunas di cabang aktif.</p>}
          {d.capped && <p className={muted}>Daftar tagihan belum lunas cabang ini panjang dan mungkin tidak lengkap. Cek juga di Kasir.</p>}
          {d.rows.some((x) => x.state === "issued" && x.outstanding === null) && <p className={muted}>Status lunas sebagian tagihan tidak dapat dimuat sekarang. Cek di Kasir.</p>}
        </div>
      )}
    </TabBody>
  );
}

// BC Pendamping (HYG-AUDIT-44): the manager of the active branch sees the guiding BC of each active plan here and may ask to replace it.
function Guiding({ tab, ctx, patient }: { tab: Tab<GuidingManage>; ctx: RenderedContext; patient: string }) {
  return (
    <TabBody tab={tab} none="" unavailable={NO_BRANCH}>
      {(d) => d.plans.length === 0 ? <p className={muted}>Tidak ada rencana aktif pasien ini di cabang aktif.</p> : (
        <ul aria-label="BC Pendamping per rencana" className={list}>
          {d.plans.map((x) => <li key={x.plan_id} className={row}><GuidingReplace ctx={ctx} patient={patient} plan={x} bcs={d.bcs} /></li>)}
        </ul>
      )}
    </TabBody>
  );
}

function Conversations({ tab }: { tab: Tabs["conversations"] }) {
  return (
    <TabBody tab={tab} none="" unavailable={NO_BRANCH}>
      {(rows) => rows.length === 0 ? <p className={muted}>Belum ada percakapan WhatsApp yang tertaut ke pasien ini.</p> : (
        <ul aria-label="Percakapan WhatsApp" className={list}>
          {rows.map((c) => (
            <li key={c.id} className={row}>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Link href={`/pesan/${c.id}`} className={tint}>{c.lastInboundAt ? `Pesan terakhir ${at(c.lastInboundAt)}` : "Percakapan"}</Link>
                <StatusBadge tone={c.state === "open" ? "success" : "neutral"}>{CONVERSATION[c.state] ?? c.state}</StatusBadge>
              </div>
              <span className={muted}>{`${c.branch ?? "Belum diarahkan ke cabang"}${c.state === "open" ? (c.windowOpen ? " · jendela 24 jam terbuka" : " · jendela 24 jam tertutup (hanya templat)") : ""}`}</span>
            </li>
          ))}
        </ul>
      )}
    </TabBody>
  );
}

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
  const contact = contactView(role, p.phone, p.address);
  const phone = (v: string | null) => contactView(role, v).phone;
  const content: Record<SectionId, { label: string; node: React.ReactNode }> = {
    ringkasan: {
      label: "Ringkasan",
      node: (
        <div className="grid min-w-0 gap-4">
        <Facts rows={[
          ["No. RM", p.mrn], ["Tanggal lahir", `${day(p.birthDate)} (${d.age} tahun)`], ["Jenis kelamin", SEX[p.sex] ?? p.sex],
          ["Identitas", NO_NUMBER[p.identityType] ?? `${IDENTITY[p.identityType] ?? p.identityType} tercatat`],
          ["No. HP", contact.phone], ["Alamat", contact.address], ["Agama", RELIGION[p.religion] ?? p.religion], ["Pekerjaan", p.occupation],
          ["Pendidikan", EDUCATION[p.education] ?? p.education], ["Status perkawinan", MARITAL[p.maritalStatus] ?? p.maritalStatus],
          ["Cabang pendaftaran", d.branchName], ["Terdaftar", at(p.createdAt)],
        ]} />
        {(PATIENT_EDITORS as readonly string[]).includes(role) && <EditPatient ctx={d.ctx} patient={p.id} before={editSnapshot(p)} />}
        {/* HYG-AUDIT-57 (0170): Koreksi NIK for a patient registered with a NIK; the database decides the 2x24 h rule.
            HYG-AUDIT-28 (0172): Lengkapi NIK for a patient registered without a number (online booking, opening import, newborn). */}
        {(NIK_CORRECTORS as readonly string[]).includes(role) && (p.identityType === "nik" || NIK_COMPLETABLE.includes(p.identityType)) &&
          <CorrectNik ctx={d.ctx} patient={p.id} complete={p.identityType !== "nik"} />}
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
                <span className={muted}>{RELATION[g.relation] ?? g.relation}{g.phone ? ` · ${phone(g.phone)}` : ""}</span>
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
    kunjungan: { label: "Kunjungan", node: <Visits tab={d.tabs.visits} /> },
    "paket-saldo": { label: "Paket & Saldo", node: <Packages tab={d.tabs.packages} patient={p.id} /> },
    "rekam-medis": { label: "Rekam Medis", node: <Records tab={d.tabs.records} /> },
    foto: { label: "Foto & Dokumen", node: <Suspense fallback={<LoadingList rows={2} label="Memuat foto" />}><MediaPanel patientId={p.id} visit={null} path={`/pasien/${p.id}`} /></Suspense> },
    resep: { label: "Resep", node: <Prescriptions tab={d.tabs.prescriptions} /> },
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
        // Tagihan (07 "Cashier & receipts": owner, manager, FO/cashier, finance) and Komunikasi (07 "WhatsApp inbox") only for their readers.
        ...(MONEY_READERS.includes(role) ? [{ id: "tagihan", label: "Tagihan", content: <Invoices tab={d.tabs.invoices} /> }] : []),
        ...(d.tabs.conversations.kind !== "none" ? [{ id: "komunikasi", label: "Komunikasi", content: <Conversations tab={d.tabs.conversations} /> }] : []),
        ...(d.guiding.kind !== "none" ? [{ id: "bc-pendamping", label: "BC Pendamping", content: <Guiding tab={d.guiding} ctx={d.ctx} patient={p.id} /> }] : []),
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
