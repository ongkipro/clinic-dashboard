// Profil Pasien (UX-29, PR-49, T-040; 19:76): tabs (?bagian=, profileTabs) of grouped sections for the acting role, the overview first. Identity,
// guardians and consents for every identity reader; clinical sections (Rekam Medis, Foto & Dokumen,
// Resep) for clinical roles only, never for the cashier or other non-clinical roles (scenario PR-49).
// The identity number is never shown (no masked column yet, DEC-056). HYG-AUDIT-34 (NEEDS-REVIEW #3): Kunjungan, Rekam Medis, Resep,
// Paket & Saldo, Tagihan and Komunikasi show real rows from the readers in tabs.ts, each only for the roles its reader admits; every
// other role gets a truthful line instead. Only the open tab is read. Every tab covers the merge cluster (survivor + active duplicates, PR-85). Contact data
// (phone, address, guardian phone) is masked for the ◐ identity roles (DEC-138 (7)).
// Foto & Dokumen (HYG-AUDIT-43): the photos by angle across visits with Bandingkan, documents as download links (_media/panel.tsx).
// Ubah Data (patient_update, revisioned) sits under Ringkasan for its editors; Salinan Rekam Medis is its own section for the
// copy roles (HYG-AUDIT-22, 17:235), under Rekam Medis. BC Pembimbing (HYG-AUDIT-44) sits on the overview for the manager of the active branch.
import { CalendarCheck, CalendarPlus, TicketPercent, Wallet } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { type DataColumn, DataTable } from "../../../../components/templates/data-table";
import { ItemCell, PersonCell } from "../../../../components/templates/person";
import { WorkRow } from "../../../../components/templates/rows";
import { DetailPage, ListPage, PageTitle, RowList } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { LinkTabs } from "../../../../components/ui/link-tabs";
import { ReadyText } from "../../../../components/ui/ready-text";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { adultText } from "../../../../lib/ready-messages";
import { missingData, NO_OCCUPATION } from "../../../../modules/patients/empty";
import { editSnapshot, NIK_COMPLETABLE, NIK_CORRECTORS, PATIENT_EDITORS } from "../../../../modules/patients/patients";
import { READERS as KASIR_READERS, rp } from "../../kasir/labels";
import { WRITERS as BOOKERS } from "../../jadwal/data";
import { FrontDeskAllergy } from "../../pemeriksaan/_alergi/front-desk";
import { MediaPanel } from "../../pemeriksaan/_media/panel";
import { type PaidNotDone, PROFILE_READERS } from "../../../../modules/patients/profile";
import { RecordView } from "../../ruang/record-view";
import { loadPatientProfile } from "./data";
import { CompleteData } from "./complete";
import { GrantConsent } from "./consent-form";
import { CorrectNik, EditPatient, GuidingReplace, WithdrawConsent } from "./forms";
import { RecordCopyPart } from "./record-copy";
import { SourcePart } from "./source-part";
import { ReferralPart, VoucherPart } from "./voucher-part";
import { ownConsent } from "./own-consent";
import { CHANNEL, EDUCATION, GUARDIAN_DOC, IDENTITY, MARITAL, NO_NUMBER, PURPOSE, RELATION, RELIGION, SEX } from "./labels";
import { CONTACT_MASKED, contactView, type InvoiceRow, SECTION, type Tab, type Tabs, type VisitRow } from "./tabs";
import type { GuidingManage } from "../../../../modules/commission/commission";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { PatientPackages } from "../../../../modules/packages/packages";

export const metadata: Metadata = { title: "Profil Pasien" };
const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground";
const day = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
// lazy: the profile carries no branch zone; Jakarta clock labelled WIB (upgrade: the registered branch's timezone from data.ts).
const at = (d: string) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(d))} WIB`;
const VISIT_KIND: Record<string, string> = { booked: "Booking", walk_in: "Datang langsung" };
const CONVERSATION: Record<string, string> = { open: "Terbuka", closed: "Selesai" };

// One tab body: "none" = the role has no reader for it (07), "unavailable" = the reader refused now (no active branch, suspended).
function TabBody<T>({ tab, none, unavailable, children }: { tab: Tab<T>; none: string; unavailable: string; children: (d: T) => React.ReactNode }) {
  if (tab.kind === "none") return <p className={muted}>{none}</p>;
  if (tab.kind === "unavailable") return <p className={muted}>{unavailable}</p>;
  return <>{children(tab.data)}</>;
}
const NO_BRANCH = "Belum bisa dimuat. Pastikan Anda sudah memilih cabang di Saya › Ganti Cabang.";

const VISIT_COLUMNS: [DataColumn<VisitRow>, ...DataColumn<VisitRow>[]] = [
  { id: "waktu", label: "Waktu datang", cell: (v) => at(v.checkedInAt) },
  { id: "cabang", label: "Cabang", cell: (v) => v.branch },
  { id: "cara", label: "Cara datang", cell: (v) => VISIT_KIND[v.kind] ?? v.kind },
  { id: "status", label: "Status", cell: (v) => (v.closed ? <StatusBadge tone="success">Selesai</StatusBadge> : <StatusBadge tone="warning">Berjalan</StatusBadge>) },
];
function Visits({ tab, records }: { tab: Tabs["visits"]; records: boolean }) {
  return (
    <TabBody tab={tab} unavailable={NO_BRANCH}
      none={`Riwayat kunjungan tidak ditampilkan untuk peran Anda.${records ? " Kunjungan dengan rekam medis tercantum di bagian Rekam Medis." : ""}`}>
      {(rows) => rows.length === 0 ? <p className={muted}>Belum ada kunjungan di cabang yang dapat Anda lihat.</p>
        : <DataTable caption="Riwayat kunjungan" columns={VISIT_COLUMNS} rows={rows} rowKey={(v) => v.id} from="32em" />}
    </TabBody>
  );
}

const signed = (state: string) => (state === "unfinished" ? <StatusBadge tone="neutral">Tidak diselesaikan</StatusBadge> : state === "signed" ? <StatusBadge tone="success">Ditandatangani</StatusBadge> : <StatusBadge tone="draft">Draf</StatusBadge>);

function Records({ tab }: { tab: Tabs["records"] }) {
  return (
    <TabBody tab={tab} unavailable={NO_BRANCH}
      none="Isi rekam medis hanya dibuka oleh dokter, penanggung jawab klinik, dan petugas rekam medis. Rencana tindakan yang ditugaskan kepada Anda ada di Ruang Tindakan.">
      {(rows) => rows.length === 0 ? <p className={muted}>Belum ada rekam medis di cabang yang dapat Anda lihat.</p> : (
        <div className="grid min-w-0 gap-3">
          <RowList label="Rekam medis">
            {rows.map((r) => (
              <WorkRow key={r.id} name={at(r.at)} badge={signed(r.state)} detail={r.branch}
                next={r.activeBranch && <Button asChild variant="outline" size="sm"><Link href={`/pemeriksaan/${r.visitId}`} prefetch={false} className="no-underline">Buka Lembar Pemeriksaan</Link></Button>}>
                {r.summary && (
                  <Facts lines rows={[
                    ["Asesmen", r.summary.assessment ?? "Belum diisi"], ["ICD-10", r.summary.icd10.length ? r.summary.icd10.join(", ") : "Belum diisi"], ["Rencana", r.summary.plan ?? "Belum diisi"],
                    ...r.summary.addenda.map((a, i): [string, string] => [`Adendum ${i + 1}`, a]),
                  ]} />
                )}
              </WorkRow>
            ))}
          </RowList>
          <p className={muted}>Yang tampil tiga rekam medis terbaru yang sudah ditandatangani di cabang ini. Setiap pembukaan tercatat di Log Audit. Rekam medis cabang lain dibuka dari cabang itu.</p>
        </div>
      )}
    </TabBody>
  );
}

// N03 (4): what was done, from the treatment record of the room; for the readers of the medical record.
function Treatments({ tab }: { tab: Tabs["treatments"] }) {
  return (
    <TabBody tab={tab} unavailable={NO_BRANCH} none="Tindakan yang dilakukan hanya dibuka oleh dokter, penanggung jawab klinik dan petugas rekam medis.">
      {(rows) => rows.length === 0 ? <p className={muted}>Belum ada tindakan selesai di cabang ini.</p> : (
        <div className="grid min-w-0 gap-2">
          {rows.map((r) => <Disclosure key={r.execution_id} summary={`${r.name}, ${at(r.finished_at)}`}><div className="min-w-0 pt-1 pb-3"><RecordView r={r} /></div></Disclosure>)}
          <p className={muted}>Paling banyak 50 tindakan terbaru di cabang ini. Setiap pembukaan tercatat di Log Audit.</p>
        </div>
      )}
    </TabBody>
  );
}

function Prescriptions({ tab }: { tab: Tabs["prescriptions"] }) {
  return (
    <TabBody tab={tab} unavailable={NO_BRANCH} none="Resep hanya dibuka oleh apoteker, dokter, penanggung jawab klinik dan petugas rekam medis.">
      {(rows) => rows.length === 0 ? <p className={muted}>Belum ada resep yang ditandatangani di cabang yang dapat Anda lihat. Draf resep ada di lembar pemeriksaan.</p> : (
        <div className="grid min-w-0 gap-3">
          <RowList label="Resep">
            {rows.map((r) => (
              <WorkRow key={r.id} name={at(r.at)} badge={signed(r.state)} detail={r.branch}>
                {r.items && (r.items.length === 0 ? <p className={muted}>Belum ada obat.</p> : (
                  <ul className="m-0 grid list-none gap-0.5 p-0 text-sm">
                    {r.items.map((i, n) => <li key={n} className="[overflow-wrap:anywhere]">{`${i.name} · ${i.quantity} · ${i.signa}`}</li>)}
                  </ul>
                ))}
              </WorkRow>
            ))}
          </RowList>
          <p className={muted}>Yang tampil tiga resep terbaru yang sudah ditandatangani di cabang ini. Setiap pembukaan tercatat di Log Audit.</p>
        </div>
      )}
    </TabBody>
  );
}

type Package = PatientPackages["packages"][number];
const PACKAGE_COLUMNS: [DataColumn<Package>, ...DataColumn<Package>[]] = [
  { id: "paket", label: "Paket", cell: (x) => x.name },
  { id: "sisa", label: "Sisa sesi", cell: (x) => <span className="tabular whitespace-nowrap">{`${x.sessions.filter((s) => s.state === "available").length} dari ${x.sessions.filter((s) => s.state !== "reversed").length}`}</span> },
  { id: "bayar", label: "Pembayaran", cell: (x) => <span className="tabular">{x.paid >= x.price ? `Lunas ${rp(x.price)}` : `Dibayar ${rp(x.paid)} dari ${rp(x.price)}`}</span> },
  { id: "berlaku", label: "Berlaku sampai", cell: (x) => day(x.last_day) },
];
function Packages({ tab }: { tab: Tabs["packages"] }) {
  return (
    <TabBody tab={tab} unavailable={NO_BRANCH}
      none="Paket dan saldo dilihat oleh Owner, manajer, kasir, dan Keuangan. Tanyakan sisa sesi ke kasir.">
      {(p) => {
        const active = p.packages.filter((x) => x.state === "active");
        return (
          <div className="grid min-w-0 gap-4">
            <Facts rows={[["Saldo", rp(p.balance)], ["Paket aktif", `${active.length} paket`], ...(p.shared_packages.length ? [["Paket dibagi ke pasien ini", `${p.shared_packages.length} paket`] as [string, string]] : [])]} />
            {active.length === 0 ? <p className={muted}>Belum ada paket aktif.</p>
              : <DataTable caption="Paket aktif" columns={PACKAGE_COLUMNS} rows={active} rowKey={(x) => x.id} from="32em" />}
          </div>
        );
      }}
    </TabBody>
  );
}

const INVOICE_COLUMNS: [DataColumn<InvoiceRow>, ...DataColumn<InvoiceRow>[]] = [
  { id: "nomor", label: "Tagihan", cell: (x) => <ItemCell name={x.number ?? "Tagihan"} href={`/kasir/${x.id}`} code={<span className="whitespace-normal">{at(x.at)} · {x.branch}</span>} /> },
  { id: "status", label: "Status", off: (x) => x.outstanding === null, cell: (x) => (x.state === "void" ? <StatusBadge tone="neutral">Dibatalkan</StatusBadge>
    : x.outstanding === null ? "Belum termuat" : x.outstanding > 0 ? <StatusBadge tone="warning">Belum lunas</StatusBadge> : <StatusBadge tone="success">Lunas</StatusBadge>) },
  { id: "total", label: "Total", numeric: true, cell: (x) => rp(x.total) },
  { id: "sisa", label: "Sisa", numeric: true, off: (x) => x.outstanding === null, cell: (x) => (x.outstanding === null ? "Belum termuat" : rp(x.outstanding)) },
];
function Invoices({ tab }: { tab: Tabs["invoices"] }) {
  return (
    <TabBody tab={tab} none="" unavailable={NO_BRANCH}>
      {(d) => (
        <div className="grid min-w-0 gap-3">
          {d.rows.length === 0
            ? <p className={muted}>{d.scope === "tenant" ? "Belum ada tagihan untuk pasien ini." : "Tidak ada tagihan yang belum lunas di cabang ini."}</p>
            : <DataTable caption="Tagihan" columns={INVOICE_COLUMNS} rows={d.rows} rowKey={(x) => x.id} from="32em" />}
          {d.scope === "branch" && <p className={muted}>Yang tampil hanya tagihan yang belum lunas di cabang ini. Riwayat lengkapnya dilihat Owner dan Keuangan.</p>}
          {d.capped && <p className={muted}>Tagihan yang belum lunas di cabang ini banyak, jadi daftar ini mungkin tidak lengkap. Cek juga di Kasir.</p>}
          {d.rows.some((x) => x.state === "issued" && x.outstanding === null) && <p className={muted}>Ada tagihan yang status lunasnya belum bisa dimuat. Cek di Kasir.</p>}
        </div>
      )}
    </TabBody>
  );
}

// Sudah dibayar, belum dikerjakan (GAPS N03): work still owed to the patient, without an amount.
const PAID_OPEN_COLUMNS: [DataColumn<PaidNotDone>, ...DataColumn<PaidNotDone>[]] = [
  { id: "layanan", label: "Layanan", cell: (x) => <ItemCell name={x.name} code={<span className="whitespace-normal">{`Dibayar lewat tagihan ${at(x.at)} · ${x.branch}`}</span>} /> },
  { id: "jumlah", label: "Belum dikerjakan", numeric: true, cell: (x) => `${x.quantity} kali` },
];
function PaidOpen({ tab }: { tab: Tabs["paidNotDone"] }) {
  return (
    <TabBody tab={tab} none="" unavailable={NO_BRANCH}>
      {(rows) => rows.length === 0 ? <p className={muted}>Tidak ada layanan yang sudah dibayar dan belum dikerjakan. Sesi paket ada di Paket &amp; Saldo.</p>
        : <DataTable caption="Sudah dibayar, belum dikerjakan" columns={PAID_OPEN_COLUMNS} rows={rows} rowKey={(x) => `${x.name}|${x.at}`} from="32em" />}
    </TabBody>
  );
}

// BC Pembimbing (HYG-AUDIT-44): the manager of the active branch sees the guiding BC of each active plan here and may ask to replace it.
function Guiding({ tab, ctx, patient }: { tab: Tab<GuidingManage>; ctx: RenderedContext; patient: string }) {
  return (
    <TabBody tab={tab} none="" unavailable={NO_BRANCH}>
      {(d) => d.plans.length === 0 ? <p className={muted}>Pasien ini belum punya rencana aktif di cabang ini.</p> : (
        <RowList label="BC Pembimbing per rencana">
          {d.plans.map((x) => <li key={x.plan_id} className="min-w-0 px-[16px] py-3"><GuidingReplace ctx={ctx} patient={patient} plan={x} bcs={d.bcs} /></li>)}
        </RowList>
      )}
    </TabBody>
  );
}

function Conversations({ tab }: { tab: Tabs["conversations"] }) {
  return (
    <TabBody tab={tab} none="" unavailable={NO_BRANCH}>
      {(rows) => (
        <div className="grid min-w-0 justify-items-start gap-3 [&>ul]:w-full">
          {rows.length === 0 ? <p className={muted}>Belum ada percakapan WhatsApp yang tertaut ke pasien ini.</p> : (
            <RowList label="Percakapan WhatsApp">
              {rows.map((c) => (
                <WorkRow key={c.id} name={c.lastInboundAt ? `Pesan terakhir ${at(c.lastInboundAt)}` : "Percakapan"} href={`/pesan/${c.id}`}
                  badge={<StatusBadge tone={c.state === "open" ? "success" : "neutral"}>{CONVERSATION[c.state] ?? c.state}</StatusBadge>}
                  detail={`${c.branch ?? "Belum diarahkan ke cabang"}${c.state === "open" ? (c.windowOpen ? " · bisa dibalas bebas" : " · lewat 24 jam, hanya bisa dikirimi pesan dari templat") : ""}`} />
              ))}
            </RowList>
          )}
          <Button asChild variant="outline" size="sm"><Link href="/pesan" className="no-underline">Buka semua pesan WhatsApp</Link></Button>
        </div>
      )}
    </TabBody>
  );
}

// Label over value, in as many columns as the card has room for; `lines`: one under the other, for clinical text.
function Facts({ rows, lines = false }: { rows: [string, string][]; lines?: boolean }) {
  return (
    <div className="@container min-w-0">
      <dl className={`m-0 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-x-6 ${lines ? "gap-y-2" : "gap-y-4 @min-[28rem]:grid-cols-2 @min-[36rem]:grid-cols-3 @min-[64rem]:grid-cols-4"}`}>
        {rows.map(([k, v]) => (
          <div key={k} className="grid min-w-0 content-start gap-0.5">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className={`m-0 min-w-0 text-sm text-foreground [overflow-wrap:anywhere] ${lines ? "" : "font-medium"}`}>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const PART: Record<string, string> = { kontak: "Kontak", "catat-persetujuan": "Catat persetujuan" };
const SIDE = ["kontak", "wali", "sumber", "diajak-oleh", "voucher", "salinan", "catat-persetujuan"];
const BACK = { label: "Daftar Pasien", href: "/pasien" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ bagian?: string | string[] }> };
async function Body({ params, searchParams }: Props) {
  const { id } = await params;
  const { bagian } = await searchParams;
  const d = await loadPatientProfile(id, typeof bagian === "string" ? bagian : undefined);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Profil Pasien" back={BACK} state={{ kind: "permission", object: "profil pasien", roles: PROFILE_READERS as Role[] }} />;
  if (d.kind === "not-found") notFound();
  const { patient: p, consents, canRecordConsent } = d.profile;
  const role = d.ctx.r;
  const active = consents.filter((c) => c.withdrawnAt === null).map((c) => c.purpose);
  const own = ownConsent(p.birthDate, consents, new Date().toISOString());
  // at 18 what was signed before can be signed again by the patient; under 18 a promo consent is not offered
  const taken = own.minor ? [...active, "marketing_wa" as const] : active.filter((x) => !own.old.includes(x));
  const contact = contactView(role, p.phone, p.address);
  const shared = p.guardians.some((g) => g.phone !== null && g.phone === p.phone); // the guardian's number is not the patient's own
  const phone = (v: string | null) => contactView(role, v).phone;
  const visits = d.tabs.visits;
  const missing = missingData(p);
  // Who may write both the social data and the NIK fills what is missing in one form; the others keep the sentence.
  const completes = (PATIENT_EDITORS as readonly string[]).includes(role) && (NIK_CORRECTORS as readonly string[]).includes(role);
  const content: Record<string, React.ReactNode> = {
    ringkasan: (
      <div className="grid min-w-0 gap-6">
        {own.ask && <p role="status" className="m-0 max-w-[70ch] text-sm" data-slot="sudah-18">Pasien sudah 18 tahun. Pastikan nomor HP ini miliknya sendiri dan minta persetujuannya sendiri di tab Persetujuan.</p>}
        {own.ask && canRecordConsent && p.phone && !CONTACT_MASKED.includes(role) && (shared
          ? <p className={muted}>Nomor HP ini juga nomor walinya, jadi jangan dikirimi pesan. Tanyakan langsung saat pasien datang.</p>
          : <Disclosure summary="Pesan untuk pasien yang sudah 18 tahun"><ReadyText name="Pesan pembaruan izin" text={adultText(d.facts, p.fullName)} phone={p.phone} note="Kirim hanya kalau sudah dipastikan nomor ini dipakai pasien sendiri. Kalau belum pasti, tanyakan saat pasien datang." /></Disclosure>)}
        {d.promoWish && <p role="status" className="m-0 max-w-[70ch] text-sm" data-slot="mau-promo">{`Pasien mencentang mau menerima promo saat booking online, ${at(d.promoWish)}. Bacakan teks Pesan promo, lalu catat persetujuannya di tab Persetujuan.`}</p>}
        {completes && <CompleteData ctx={d.ctx} patient={p.id} before={editSnapshot(p)} missing={missing} nik={NIK_COMPLETABLE.includes(p.identityType)} />}
        {!completes && missing.length > 0 && <p className="m-0 max-w-[70ch] text-sm" data-slot="data-kurang">{`Belum diisi: ${missing.join(", ")}. Tanyakan saat pasien datang.`}</p>}
        <Facts rows={[
          ["No. RM", p.mrn], ["Tanggal lahir", `${day(p.birthDate)} (${d.age} tahun)`], ["Jenis kelamin", SEX[p.sex] ?? p.sex],
          ["Identitas", NO_NUMBER[p.identityType] ?? `${IDENTITY[p.identityType] ?? p.identityType} tercatat`],
          ["Agama", RELIGION[p.religion] ?? p.religion], ["Pekerjaan", NO_OCCUPATION.includes(p.occupation) ? "Belum diisi" : p.occupation],
          ["Pendidikan", EDUCATION[p.education] ?? p.education], ["Status perkawinan", MARITAL[p.maritalStatus] ?? p.maritalStatus],
          ["Cabang pendaftaran", d.branchName], ["Terdaftar", at(p.createdAt)],
          ...(visits.kind === "ok" ? [["Kunjungan terakhir di cabang Anda", visits.data[0] ? `${at(visits.data[0].checkedInAt)} · ${visits.data[0].branch}` : "Belum ada"] as [string, string]] : []),
        ]} />
        <div className="flex min-w-0 flex-wrap items-start gap-2 border-t border-border pt-4 empty:hidden">
          {(PATIENT_EDITORS as readonly string[]).includes(role) && <EditPatient ctx={d.ctx} patient={p.id} before={editSnapshot(p)} />}
          {/* HYG-AUDIT-57 (0170): Koreksi NIK for a patient registered with a NIK; the database decides the 2x24 h rule.
              HYG-AUDIT-28 (0172): Lengkapi NIK for a patient registered without a number (online booking, opening import, newborn). */}
          {(NIK_CORRECTORS as readonly string[]).includes(role) && (p.identityType === "nik" || (NIK_COMPLETABLE.includes(p.identityType) && !(completes && missing.includes("nomor identitas")))) &&
            <CorrectNik ctx={d.ctx} patient={p.id} complete={p.identityType !== "nik"} />}
        </div>
      </div>
    ),
    kontak: <Facts rows={[["No. HP", contact.phone], ["Alamat", contact.address], ["Persetujuan yang berlaku", active.map((x) => PURPOSE[x] ?? x).join(", ") || "Belum ada"]]} />,
    wali: p.guardians.length === 0
      ? <p className={muted}>Tidak ada wali tercatat.</p>
      : (
        <ul className="m-0 grid list-none gap-3 p-0">
          {p.guardians.map((g, i) => <li key={i}><PersonCell name={g.name} detail={`${RELATION[g.relation] ?? g.relation}${g.phone ? ` · ${phone(g.phone)}` : ""}${g.document ? ` · ${GUARDIAN_DOC[g.document] ?? "Dokumen"} sudah dilihat` : " · dokumen belum dilihat"}`} /></li>)}
        </ul>
      ),
    persetujuan: (
      <div className="grid min-w-0 gap-4">
        {consents.length === 0 ? <p className={muted}>Belum ada persetujuan tercatat.</p> : (
          <RowList label="Persetujuan pasien">
            {consents.map((c) => (
              <WorkRow key={c.id} name={PURPOSE[c.purpose] ?? c.purpose}
                badge={c.withdrawnAt === null ? <StatusBadge tone="success">Aktif</StatusBadge> : <StatusBadge tone="neutral">Ditarik</StatusBadge>}
                detail={`Disetujui ${at(c.grantedAt)} · ${CHANNEL[c.grantChannel] ?? c.grantChannel}${c.withdrawnAt ? ` · ditarik ${at(c.withdrawnAt)} (${CHANNEL[c.withdrawChannel ?? ""] ?? c.withdrawChannel}${c.withdrawnBy === null ? ", oleh pasien sendiri" : ""})` : own.old.includes(c.purpose) ? " · dicatat sebelum pasien 18 tahun, minta persetujuan pasien sendiri" : ""}`}>
                {canRecordConsent && c.withdrawnAt === null && c.purpose !== "care_notice" && (
                  <WithdrawConsent ctx={d.ctx} patient={p.id} consent={c.id} label={PURPOSE[c.purpose] ?? c.purpose} />
                )}
              </WorkRow>
            ))}
          </RowList>
        )}
        {consents.length > 0 && (
          <Disclosure summary="Detail teknis">
            <ul aria-label="Versi teks persetujuan" className={`${muted} grid list-none gap-1 p-0`}>
              {consents.map((c) => <li key={c.id}>{`${PURPOSE[c.purpose] ?? c.purpose}, ${at(c.grantedAt)}: teks versi ${c.textVersion}`}</li>)}
            </ul>
          </Disclosure>
        )}
        <p className={muted}>Persetujuan tindakan dicatat di Persetujuan Tindakan saat kunjungan.</p>
      </div>
    ),
    "catat-persetujuan": <div className="grid min-w-0 gap-3">{own.minor && <p className={muted}>Persetujuan promo hanya untuk pasien 18 tahun ke atas.</p>}<GrantConsent ctx={d.ctx} patient={p.id} texts={d.texts} active={taken} /></div>,
    kunjungan: <div className="grid min-w-0 gap-4"><Visits tab={visits} records={d.profile.sections.includes("rekam-medis")} />{role === "fo_cashier" && <Suspense><FrontDeskAllergy patient={p.id} /></Suspense>}</div>,
    "paket-saldo": <Packages tab={d.tabs.packages} />,
    "belum-dikerjakan": <PaidOpen tab={d.tabs.paidNotDone} />,
    tagihan: <Invoices tab={d.tabs.invoices} />,
    "rekam-medis": <Records tab={d.tabs.records} />,
    foto: <Suspense fallback={<LoadingList rows={2} label="Memuat foto" />}><MediaPanel patientId={p.id} visit={null} path={`/pasien/${p.id}`} /></Suspense>,
    tindakan: <Treatments tab={d.tabs.treatments} />,
    resep: <Prescriptions tab={d.tabs.prescriptions} />,
    salinan: <Suspense fallback={<LoadingList rows={2} label="Memuat salinan" />}><RecordCopyPart ctx={d.ctx} patient={p.id} /></Suspense>,
    komunikasi: <Conversations tab={d.tabs.conversations} />,
    voucher: <Suspense fallback={<LoadingList rows={2} label="Memuat voucher" />}><VoucherPart ctx={d.ctx} patient={p.id} /></Suspense>,
    sumber: <Suspense fallback={<LoadingList rows={1} label="Memuat sumber pasien" />}><SourcePart ctx={d.ctx} patient={p.id} /></Suspense>,
    "diajak-oleh": <Suspense fallback={<LoadingList rows={1} label="Memuat pengajak" />}><ReferralPart ctx={d.ctx} patient={p.id} /></Suspense>,
    "bc-pendamping": <Guiding tab={d.guiding} ctx={d.ctx} patient={p.id} />,
  };
  // The parts of the tab; the overview also shows Kontak, and Persetujuan the form beside the list. Short parts stand in the side column.
  const parts = d.tab.sections.flatMap((x) => [x, ...(x === "ringkasan" ? ["kontak"] : x === "persetujuan" && canRecordConsent ? ["catat-persetujuan"] : [])]);
  return (
    <DetailPage
      as="section"
      back={BACK}
      title={p.fullName}
      status={missing.length > 0 ? { tone: "warning", label: "Data belum lengkap" } : undefined}
      avatar
      subtitle={`${p.mrn} · ${d.age} tahun · ${SEX[p.sex] ?? p.sex}`}
      primaryAction={BOOKERS.includes(role) ? { label: "Buat Janji", href: `/jadwal/baru?pasien=${p.id}`, icon: <CalendarPlus aria-hidden="true" /> } : undefined}
      secondary={[
        ...(d.freeControl ? [{ label: "Kontrol Gratis", href: `/jadwal/kontrol/gratis?pasien=${p.id}`, icon: <CalendarCheck aria-hidden="true" /> }] : []),
        ...(["owner", "manager"].includes(role) ? [{ label: "Beri Voucher", href: `/pasien/${p.id}?bagian=voucher#beri-voucher`, icon: <TicketPercent aria-hidden="true" /> }] : []),
        ...(KASIR_READERS.has(role) ? [{ label: "Paket & Saldo di Kasir", href: `/kasir/paket-saldo/${p.id}`, icon: <Wallet aria-hidden="true" /> }] : []),
      ]}
      sections={parts.map((x) => ({ id: x, label: PART[x] ?? SECTION[x], content: content[x], side: SIDE.includes(x) }))}
    >
      <LinkTabs as="nav" label="Bagian profil"
        items={d.bar.map((t, i) => ({ label: t.label, active: t === d.tab, href: i === 0 ? `/pasien/${p.id}` : `/pasien/${p.id}?bagian=${t.id}` }))} />
    </DetailPage>
  );
}

export default function Page(props: Props) {
  return (
    <Suspense fallback={<section className="grid w-full min-w-0 gap-4"><PageTitle title="Profil Pasien" back={BACK} /><LoadingList label="Memuat profil pasien" /></section>}>
      <Body {...props} />
    </Suspense>
  );
}
