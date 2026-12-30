// Profil Pasien (UX-29, PR-49, T-040; 19:76): tabs (?bagian=, profileTabs) of grouped sections for the acting role. The first one answers what the
// role asks first (overview-part.tsx, AU-front-5); civil data, guardians and contact stand in Data Diri. Identity,
// guardians and consents for every identity reader; clinical sections (Rekam Medis, Foto & Dokumen,
// Resep) for clinical roles only, never for the cashier or other non-clinical roles (scenario PR-49).
// The identity number is never shown (no masked column yet, DEC-056). HYG-AUDIT-34 (NEEDS-REVIEW #3): Kunjungan, Rekam Medis, Resep,
// Paket & Saldo, Tagihan and Komunikasi show real rows from the readers in tabs.ts, each only for the roles its reader admits; every
// other role gets a truthful line instead. Only the open tab is read. Every tab covers the merge cluster (survivor + active duplicates, PR-85). Contact data
// (phone, address, guardian phone) is masked for the ◐ identity roles (DEC-138 (7)).
// Foto & Dokumen (HYG-AUDIT-43): the photos by angle across visits with Bandingkan, documents as download links (_media/panel.tsx).
// Ubah Data (patient_update, revisioned) sits under Data Diri for its editors; Salinan Rekam Medis is its own section for the
// copy roles (HYG-AUDIT-22, 17:235), under Rekam Medis. BC Pembimbing (HYG-AUDIT-44) sits on the overview for the manager of the active branch.
import { CalendarCheck, CalendarPlus, TicketPercent, Wallet } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { type DataColumn, DataTable, Pager } from "../../../../components/templates/data-table";
import { ItemCell, PersonCell } from "../../../../components/templates/person";
import { WorkRow } from "../../../../components/templates/rows";
import { DetailPage, ListPage, RowList } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { LinkTabs } from "../../../../components/ui/link-tabs";
import { ReadyText } from "../../../../components/ui/ready-text";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { adultText } from "../../../../lib/ready-messages";
import { isCalendarDate } from "../../../../modules/accounting/ledger/ledger";
import { missingData, NO_OCCUPATION } from "../../../../modules/patients/empty";
import { editSnapshot, NIK_COMPLETABLE, NIK_CORRECTORS, PATIENT_EDITORS } from "../../../../modules/patients/patients";
import { READERS as KASIR_READERS, rp } from "../../kasir/labels";
import { WRITERS as BOOKERS } from "../../jadwal/data";
import { ContactLinks } from "../../jadwal/janji-view";
import { FrontDeskAllergy } from "../../pemeriksaan/_alergi/front-desk";
import { MediaPanel } from "../../pemeriksaan/_media/panel";
import { type PaidNotDone, PROFILE_READERS } from "../../../../modules/patients/profile";
import { RecordView } from "../../ruang/record-view";
import { when } from "../../templat/labels";
import { loadPatientProfile } from "./data";
import { CompleteData } from "./complete";
import { GrantConsent } from "./consent-form";
import { CorrectNik, EditPatient, GuidingReplace, WithdrawConsent } from "./forms";
import { GuardianCard } from "./wali-form";
import { OnlineChecksPart } from "./online-checks-part";
import { PageLinkPart } from "./page-link-part";
import { AccessPart } from "./akses-part";
import { HistoryPart, NextUp, WishPart } from "./hubungan-part";
import { MainDoctorPart } from "./dokter-part";
import { AllergyNow, ComplaintNow, MoneyNow, PhotosNow, PlanNow, TreatmentsNow, VisitsNow } from "./overview-part";
import { LettersPart } from "./surat-part";
import { PlansPart } from "./rencana-part";
import { PROGRESS_READERS } from "../../../../modules/clinical/progress/progress";
import { RESULT_READERS } from "../../../../modules/clinical/results/results";
import { RoutinePart } from "./rutinitas-part";
import { RecordCopyPart } from "./record-copy";
import { SourcePart } from "./source-part";
import { MEMBER_READERS, MemberNow } from "./member-now";
import { ReferralPart, VoucherPart } from "./voucher-part";
import { ownConsent } from "./own-consent";
import { CHANNEL, EDUCATION, GUARDIAN_DOC, IDENTITY, MARITAL, NO_NUMBER, PURPOSE, RELATION, RELIGION, SEX } from "./labels";
import { CAUTION_READERS, CONTACT_MASKED, contactView, type InvoiceRow, overviewParts, pageRangeText, parsePage, RECORD_READERS, SECTION, type Tab, type Tabs, type VisitRow } from "./tabs";
import type { GuidingManage } from "../../../../modules/commission/commission";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { PatientPackages } from "../../../../modules/packages/packages";
import { OldSystemLine } from "../impor/old-system";

export const metadata: Metadata = { title: "Profil Pasien" };
const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground";
const day = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
// "12 Des 2026, 14.05 WITA": every time on the page in the zone of the branch where the reader works (d.tz), also for a visit elsewhere.
type At = (d: string) => string;
const VISIT_KIND: Record<string, string> = { booked: "Booking", walk_in: "Datang langsung" };
const CONVERSATION: Record<string, string> = { open: "Terbuka", closed: "Selesai" };

// One tab body: "none" = the role has no reader for it (07), "unavailable" = the reader refused now (no active branch, suspended).
function TabBody<T>({ tab, none, unavailable, children }: { tab: Tab<T>; none: string; unavailable: string; children: (d: T) => React.ReactNode }) {
  if (tab.kind === "none") return <p className={muted}>{none}</p>;
  if (tab.kind === "unavailable") return <p className={muted}>{unavailable}</p>;
  return <>{children(tab.data)}</>;
}
const NO_BRANCH = "Belum bisa dimuat. Pastikan Anda sudah memilih cabang di Saya › Ganti Cabang.";

const visitColumns = (at: At): [DataColumn<VisitRow>, ...DataColumn<VisitRow>[]] => [
  { id: "waktu", label: "Waktu datang", cell: (v) => at(v.checkedInAt) },
  { id: "cabang", label: "Cabang", cell: (v) => v.branch },
  { id: "cara", label: "Cara datang", cell: (v) => VISIT_KIND[v.kind] ?? v.kind },
  { id: "status", label: "Status", cell: (v) => (v.cancelled ? <StatusBadge tone="neutral">Dibatalkan</StatusBadge> : v.closed ? <StatusBadge tone="success">Selesai</StatusBadge> : <StatusBadge tone="warning">Berjalan</StatusBadge>) },
];
function Visits({ tab, records, at, patientId }: { tab: Tabs["visits"]; records: boolean; at: At; patientId: string }) {
  return (
    <TabBody tab={tab} unavailable={NO_BRANCH}
      none={`Riwayat kunjungan tidak ditampilkan untuk peran Anda.${records ? " Kunjungan dengan rekam medis tercantum di bagian Rekam Medis." : ""}`}>
      {(rows) => rows.length === 0 ? <p className={muted}>Belum ada kunjungan di cabang yang dapat Anda lihat.</p> : (
        <div className="grid min-w-0 gap-3">
          <DataTable caption="Riwayat kunjungan" columns={visitColumns(at)} rows={rows} rowKey={(v) => v.id} from="32em" />
          {tab.kind === "ok" && tab.page && tab.page.count > 1 && (
            <Pager text={pageRangeText(tab.page, rows.length)} prefetch={false}
              pages={{ current: tab.page.current, count: tab.page.count, href: (n) => `/pasien/${patientId}?bagian=kunjungan${n > 1 ? `&hal=${n}` : ""}#kunjungan` }} />
          )}
        </div>
      )}
    </TabBody>
  );
}

const signed = (state: string) => (state === "unfinished" ? <StatusBadge tone="neutral">Tidak diselesaikan</StatusBadge> : state === "signed" ? <StatusBadge tone="success">Ditandatangani</StatusBadge> : <StatusBadge tone="draft">Draf</StatusBadge>);

function Records({ tab, at, patientId, opened }: { tab: Tabs["records"]; at: At; patientId: string; opened: boolean }) {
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
          {tab.kind === "ok" && tab.page && tab.page.count > 1 && (
            <Pager text={pageRangeText(tab.page, rows.length)} prefetch={false}
              pages={{ current: tab.page.current, count: tab.page.count, href: (n) => `/pasien/${patientId}?bagian=rekam-medis${n > 1 ? `&hal-rm=${n}` : ""}#rekam-medis` }} />
          )}
          <p className={muted}>{opened
            ? "Yang tampil tiga rekam medis terbaru yang sudah ditandatangani di cabang ini. Setiap pembukaan tercatat di Log Audit. Rekam medis cabang lain dibuka dari cabang itu."
            : "Isi rekam medis tampil untuk tiga yang terbaru, di halaman 1. Yang lain dibuka lewat Buka Lembar Pemeriksaan di cabangnya."}</p>
        </div>
      )}
    </TabBody>
  );
}

// N03 (4): what was done, from the treatment record of the room; for the readers of the medical record.
function Treatments({ tab, at }: { tab: Tabs["treatments"]; at: At }) {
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

function Prescriptions({ tab, at, patientId, opened }: { tab: Tabs["prescriptions"]; at: At; patientId: string; opened: boolean }) {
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
          {tab.kind === "ok" && tab.page && tab.page.count > 1 && (
            <Pager text={pageRangeText(tab.page, rows.length)} prefetch={false}
              pages={{ current: tab.page.current, count: tab.page.count, href: (n) => `/pasien/${patientId}?bagian=resep${n > 1 ? `&hal-resep=${n}` : ""}#resep` }} />
          )}
          <p className={muted}>{opened
            ? "Yang tampil tiga resep terbaru yang sudah ditandatangani di cabang ini. Setiap pembukaan tercatat di Log Audit."
            : "Isi resep tampil untuk tiga yang terbaru, di halaman 1."}</p>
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

const invoiceColumns = (at: At): [DataColumn<InvoiceRow>, ...DataColumn<InvoiceRow>[]] => [
  { id: "nomor", label: "Tagihan", cell: (x) => <ItemCell name={x.number ?? "Tagihan"} href={`/kasir/${x.id}`} code={<span className="whitespace-normal">{at(x.at)} · {x.branch}</span>} /> },
  { id: "status", label: "Status", cell: (x) => (x.state === "void" ? <StatusBadge tone="neutral">Dibatalkan</StatusBadge>
    : x.outstanding > 0 ? <StatusBadge tone="warning">Belum lunas</StatusBadge> : <StatusBadge tone="success">Lunas</StatusBadge>) },
  { id: "total", label: "Total", numeric: true, cell: (x) => rp(x.total) },
  { id: "sisa", label: "Sisa", numeric: true, cell: (x) => rp(x.outstanding) },
];
function Invoices({ tab, at }: { tab: Tabs["invoices"]; at: At }) {
  return (
    <TabBody tab={tab} none="" unavailable={NO_BRANCH}>
      {(d) => (
        <div className="grid min-w-0 gap-3">
          {d.rows.length === 0
            ? <p className={muted}>{d.scope === "tenant" ? "Belum ada tagihan untuk pasien ini." : "Belum ada tagihan untuk pasien ini di cabang ini."}</p>
            : <DataTable caption="Tagihan" columns={invoiceColumns(at)} rows={d.rows} rowKey={(x) => x.id} from="32em" />}
          {d.scope === "branch" && <p className={muted}>Yang tampil hanya tagihan di cabang ini. Tagihan di cabang lain dilihat Owner dan Keuangan.</p>}
          {d.capped && <p className={muted}>Ini 30 tagihan terbaru. Yang lebih lama dicari di Kasir dengan nomornya.</p>}
        </div>
      )}
    </TabBody>
  );
}

// Sudah dibayar, belum dikerjakan (GAPS N03): work still owed to the patient, without an amount.
const paidOpenColumns = (at: At): [DataColumn<PaidNotDone>, ...DataColumn<PaidNotDone>[]] => [
  { id: "layanan", label: "Layanan", cell: (x) => <ItemCell name={x.name} code={<span className="whitespace-normal">{`Dibayar lewat tagihan ${at(x.at)} · ${x.branch}`}</span>} /> },
  { id: "jumlah", label: "Belum dikerjakan", numeric: true, cell: (x) => `${x.quantity} kali` },
];
function PaidOpen({ tab, at }: { tab: Tabs["paidNotDone"]; at: At }) {
  return (
    <TabBody tab={tab} none="" unavailable={NO_BRANCH}>
      {(rows) => rows.length === 0 ? <p className={muted}>Tidak ada layanan yang sudah dibayar dan belum dikerjakan. Sesi paket ada di Paket &amp; Saldo.</p>
        : <DataTable caption="Sudah dibayar, belum dikerjakan" columns={paidOpenColumns(at)} rows={rows} rowKey={(x) => `${x.name}|${x.at}`} from="32em" />}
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

function Conversations({ tab, at }: { tab: Tabs["conversations"]; at: At }) {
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
          {tab.kind === "ok" && tab.total !== undefined && <Pager shown={10} total={tab.total} noun="percakapan terbaru" hint="Yang lain dicari di Pesan." />}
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

const PART: Record<string, string> = {
  kontak: "Kontak", "catat-persetujuan": "Catat persetujuan", "paket-tagihan": "Paket & Tagihan", "tindakan-terakhir": "Kulit & tindakan", "rencana-ringkas": "Rencana", "foto-terakhir": "Foto terakhir", "kunjungan-terakhir": "Kunjungan terakhir",
};
const SIDE = ["kontak", "wali", "sumber", "diajak-oleh", "voucher", "salinan", "foto-terakhir", "dokter-utama", "catatan-layanan"];
const BACK = { label: "Daftar Pasien", href: "/pasien" };
type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ bagian?: string | string[]; sebelum?: string | string[]; hal?: string | string[]; "hal-rm"?: string | string[]; "hal-resep"?: string | string[] }>;
};
async function Body({ params, searchParams }: Props) {
  const { id } = await params;
  const sp = await searchParams;
  const { bagian, sebelum } = sp;
  const d = await loadPatientProfile(id, typeof bagian === "string" ? bagian : undefined, {
    visits: parsePage(sp.hal),
    records: parsePage(sp["hal-rm"]),
    prescriptions: parsePage(sp["hal-resep"]),
  });
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Profil Pasien" back={BACK} state={{ kind: "permission", object: "profil pasien", roles: PROFILE_READERS as Role[] }} />;
  if (d.kind === "not-found") notFound();
  const { patient: p, consents, canRecordConsent } = d.profile;
  const role = d.ctx.r;
  const at: At = (x) => when(x, d.tz);
  const active = consents.filter((c) => c.withdrawnAt === null).map((c) => c.purpose);
  const own = ownConsent(p.birthDate, consents, new Date().toISOString());
  // at 18 what was signed before can be signed again by the patient; under 18 a promo consent is not offered
  const taken = own.minor ? [...active, "marketing_wa" as const] : active.filter((x) => !own.old.includes(x));
  const contact = contactView(role, p.phone, p.address);
  const shared = p.guardians.some((g) => g.phone !== null && g.phone === p.phone); // the guardian's number is not the patient's own
  const phone = (v: string | null) => contactView(role, v).phone;
  const visits = d.tabs.visits;
  const lastVisit = visits.kind === "ok" ? visits.data.find((v) => !v.cancelled) : undefined;
  const canEdit = (PATIENT_EDITORS as readonly string[]).includes(role);
  const clinicalOpened = (d.tabs.records.kind === "ok" ? d.tabs.records.page?.current ?? 1 : 1) === 1
    && (d.tabs.prescriptions.kind === "ok" ? d.tabs.prescriptions.page?.current ?? 1 : 1) === 1;
  const missing = missingData({ ...p, needsGuardian: d.age < 18 && p.guardians.length === 0 });
  // Who may write both the social data and the NIK fills what is missing in one form; the others keep the sentence.
  const completes = canEdit && (NIK_CORRECTORS as readonly string[]).includes(role);
  const branch = d.ctx.b || null;
  const first = d.tab === d.bar[0];
  // Every card of the overview reads on its own, so it stands under its own Suspense.
  const card = (rows: number, label: string, node: React.ReactNode) => <Suspense fallback={<LoadingList rows={rows} label={label} />}>{node}</Suspense>;
  // What has to be settled with the patient: the answer of an adult, the wish for promo messages, and for the desk what is still missing in Data Diri.
  const asks = [own.ask, d.promoWish, overviewParts(role).includes("kunjungan-terakhir") && missing.length > 0].some(Boolean);
  const content: Record<string, React.ReactNode> = {
    "paket-tagihan": <MoneyNow tabs={d.tabs} patient={p.id} />,
    "kunjungan-terakhir": <VisitsNow tabs={d.tabs} tz={d.tz} patient={p.id} />,
    "tindakan-terakhir": card(3, "Memuat kulit dan tindakan", <TreatmentsNow role={role} patient={p.id} branch={branch} />),
    "rencana-ringkas": card(2, "Memuat rencana", <PlanNow role={role} patient={p.id} branch={branch} />),
    "foto-terakhir": card(2, "Memuat foto", <PhotosNow role={role} patient={p.id} tz={d.tz} />),
    surat: card(2, "Memuat surat", <LettersPart patient={p.id} at={at} />),
    "riwayat-akses": card(4, "Memuat riwayat akses", <AccessPart patient={p.id} before={typeof sebelum === "string" && isCalendarDate(sebelum) ? sebelum : null} every={role === "owner"} />),
    "data-diri": (
      <div className="grid min-w-0 gap-6">
        {completes && <CompleteData ctx={d.ctx} patient={p.id} before={editSnapshot(p)} missing={missing} nik={NIK_COMPLETABLE.includes(p.identityType)} />}
        {!completes && missing.length > 0 && <p className="m-0 max-w-[70ch] text-sm" data-slot="data-kurang">{`Belum diisi: ${missing.join(", ")}. Tanyakan saat pasien datang.`}</p>}
        <Facts rows={[
          ["No. RM", p.mrn], ["Tanggal lahir", `${day(p.birthDate)} (${d.age} tahun)`], ["Jenis kelamin", SEX[p.sex] ?? p.sex],
          ["Identitas", NO_NUMBER[p.identityType] ?? `${IDENTITY[p.identityType] ?? p.identityType} tercatat`],
          ["Agama", RELIGION[p.religion] ?? p.religion], ["Pekerjaan", NO_OCCUPATION.includes(p.occupation) ? "Belum diisi" : p.occupation],
          ["Pendidikan", EDUCATION[p.education] ?? p.education], ["Status perkawinan", MARITAL[p.maritalStatus] ?? p.maritalStatus],
          ["Cabang pendaftaran", d.branchName], ["Terdaftar", at(p.createdAt)],
          ...(visits.kind === "ok" ? [["Kunjungan terakhir di cabang Anda", lastVisit ? `${at(lastVisit.checkedInAt)} · ${lastVisit.branch}` : "Belum ada"] as [string, string]] : []),
        ]} />
        <div className="flex min-w-0 flex-wrap items-start gap-2 border-t border-border pt-4 empty:hidden">
          {canEdit && <EditPatient ctx={d.ctx} patient={p.id} before={editSnapshot(p)} hasGuardian={p.guardians.length > 0} />}
          {/* HYG-AUDIT-57 (0170): Koreksi NIK for a patient registered with a NIK; the database decides the 2x24 h rule.
              HYG-AUDIT-28 (0172): Lengkapi NIK for a patient registered without a number (online booking, opening import, newborn). */}
          {(NIK_CORRECTORS as readonly string[]).includes(role) && (p.identityType === "nik" || (NIK_COMPLETABLE.includes(p.identityType) && !(completes && missing.includes("nomor identitas")))) &&
            <CorrectNik ctx={d.ctx} patient={p.id} complete={p.identityType !== "nik"} />}
        </div>
      </div>
    ),
    kontak: (
      <div className="grid min-w-0 gap-3">
        <Facts rows={[["No. HP", contact.phone], ["Alamat", contact.address], ["Persetujuan yang berlaku", active.map((x) => PURPOSE[x] ?? x).join(", ") || "Belum ada"]]} />
        {d.contact && (d.contact.phone || d.contact.conversation) && (
          <div className="flex min-w-0 flex-wrap gap-2">
            <ContactLinks contact={d.contact} patientId={p.id} name={p.fullName} />
          </div>
        )}
      </div>
    ),
    wali: (
      <GuardianCard ctx={d.ctx} patient={p.id} canEdit={canEdit}
        empty={d.age >= 18 ? "Tidak ada wali tercatat."
          : canEdit ? "Pasien di bawah 18 tahun belum punya wali. Tambahkan di sini." : "Pasien di bawah 18 tahun belum punya wali. Minta front office mencatatnya."}
        // only what this role may see leaves the server: a masked role gets no number in the form's data either
        rows={p.guardians.map((g) => ({ guardian: canEdit ? g : { ...g, phone: null }, view: (
          <>
            <PersonCell name={g.name} detail={`${RELATION[g.relation] ?? g.relation}${g.phone ? ` · ${phone(g.phone)}` : ""}${g.document ? ` · ${GUARDIAN_DOC[g.document] ?? "Dokumen"} sudah dilihat` : " · dokumen belum dilihat"}`} />
            {g.phone && !CONTACT_MASKED.includes(role) && (
              <div className="-ml-3 flex min-w-0 flex-wrap items-center gap-1">
                <ContactLinks quiet contact={{ conversation: null, phone: g.phone, masked: false }} patientId={p.id} name={g.name} />
              </div>
            )}
          </>
        ) }))} />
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
    kunjungan: <div className="grid min-w-0 gap-4"><Visits at={at} tab={visits} records={d.profile.sections.includes("rekam-medis")} patientId={p.id} />{role === "fo_cashier" && <Suspense><FrontDeskAllergy patient={p.id} /></Suspense>}</div>,
    rencana: <Suspense fallback={<LoadingList rows={2} label="Memuat rencana" />}><PlansPart ctx={d.ctx} patient={p.id} books={BOOKERS.includes(role)} /></Suspense>,
    rutinitas: <Suspense fallback={<LoadingList rows={2} label="Memuat rutinitas" />}><RoutinePart ctx={d.ctx} patient={p.id} /></Suspense>,
    "paket-saldo": <Packages tab={d.tabs.packages} />,
    "belum-dikerjakan": <PaidOpen at={at} tab={d.tabs.paidNotDone} />,
    tagihan: <Invoices at={at} tab={d.tabs.invoices} />,
    "rekam-medis": <div className="grid min-w-0 gap-4"><Records at={at} tab={d.tabs.records} patientId={p.id} opened={clinicalOpened} />{RECORD_READERS.includes(role) && <Suspense fallback={null}><OnlineChecksPart patient={p.id} /></Suspense>}</div>,
    foto: <div className="grid min-w-0 gap-4">{PROGRESS_READERS.includes(role) && <Button asChild variant="outline" className="justify-self-start"><Link href={`/pasien/${p.id}/perkembangan`} prefetch={false} className="no-underline">Perkembangan</Link></Button>}{RESULT_READERS.includes(role) && <Button asChild variant="outline" className="justify-self-start"><Link href={`/pasien/${p.id}/hasil`} prefetch={false} className="no-underline">Gambar Hasil</Link></Button>}<Suspense fallback={<LoadingList rows={2} label="Memuat foto" />}><MediaPanel patientId={p.id} visit={null} path={`/pasien/${p.id}`} /></Suspense></div>,
    tindakan: <Treatments at={at} tab={d.tabs.treatments} />,
    resep: <Prescriptions at={at} tab={d.tabs.prescriptions} patientId={p.id} opened={clinicalOpened} />,
    salinan: <Suspense fallback={<LoadingList rows={2} label="Memuat salinan" />}><RecordCopyPart ctx={d.ctx} patient={p.id} /></Suspense>,
    komunikasi: <div className="grid min-w-0 gap-6"><Conversations at={at} tab={d.tabs.conversations} /><Suspense fallback={<LoadingList rows={3} label="Memuat riwayat hubungan" />}><HistoryPart ctx={d.ctx} patient={p.id} branch={p.registeredBranchId} at={at} /></Suspense></div>,
    "catatan-layanan": <Suspense fallback={<LoadingList rows={1} label="Memuat catatan layanan" />}><WishPart ctx={d.ctx} patient={p.id} branch={p.registeredBranchId} at={at} /></Suspense>,
    voucher: <Suspense fallback={<LoadingList rows={2} label="Memuat voucher" />}><VoucherPart ctx={d.ctx} patient={p.id} /></Suspense>,
    sumber: <Suspense fallback={<LoadingList rows={1} label="Memuat sumber pasien" />}><SourcePart ctx={d.ctx} patient={p.id} /></Suspense>,
    "diajak-oleh": <Suspense fallback={<LoadingList rows={1} label="Memuat pengajak" />}><ReferralPart ctx={d.ctx} patient={p.id} /></Suspense>,
    "halaman-pasien": <Suspense fallback={<LoadingList rows={1} label="Memuat Halaman Pasien" />}><PageLinkPart ctx={d.ctx} patient={p.id} tz={d.tz} /></Suspense>,
    "dokter-utama": <Suspense fallback={<LoadingList rows={1} label="Memuat dokter utama" />}><MainDoctorPart ctx={d.ctx} patient={p.id} at={at} /></Suspense>,
    "bc-pendamping": <Guiding tab={d.guiding} ctx={d.ctx} patient={p.id} />,
  };
  // The parts of the tab; the overview is the cards of the role, Data Diri also shows Kontak, and Persetujuan the form, whose text the patient reads, with what is recorded beside it. Short parts stand in the side column.
  const parts = d.tab.sections.flatMap((x) => [x, ...(x === "data-diri" ? ["kontak"] : x === "persetujuan" && canRecordConsent ? ["catat-persetujuan"] : [])])
    .flatMap((x) => (x === "ringkasan" ? overviewParts(role) : [x]));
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
      sections={parts.map((x) => ({ id: x, label: PART[x] ?? SECTION[x], content: content[x], side: SIDE.includes(x) || (x === "persetujuan" && parts.includes("catat-persetujuan")) }))}
    >
      <Suspense fallback={null}><NextUp role={role} patient={p.id} books={BOOKERS.includes(role)} /></Suspense>
      <Suspense fallback={null}><ComplaintNow patient={p.id} name={p.fullName} tz={d.tz} /></Suspense>
      {MEMBER_READERS.includes(role) && <Suspense fallback={null}><MemberNow patient={p.id} /></Suspense>}
      <Suspense fallback={null}><OldSystemLine patient={p.id} /></Suspense>
      <LinkTabs as="nav" label="Bagian profil" fold={false}
        items={d.bar.map((t, i) => ({ label: t.label, active: t === d.tab, href: i === 0 ? `/pasien/${p.id}` : `/pasien/${p.id}?bagian=${t.id}` }))} />
      {first && CAUTION_READERS.includes(role) && <Suspense fallback={<LoadingList rows={1} label="Memuat alergi" />}><AllergyNow patient={p.id} /></Suspense>}
      {first && asks && (
        <div className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4">
          {own.ask && <p role="status" className="m-0 max-w-[70ch] text-sm" data-slot="sudah-18">Pasien sudah 18 tahun. Pastikan nomor HP ini miliknya sendiri dan minta persetujuannya sendiri di tab Persetujuan.</p>}
          {own.ask && canRecordConsent && p.phone && !CONTACT_MASKED.includes(role) && (shared
            ? <p className={muted}>Nomor HP ini juga nomor walinya, jadi jangan dikirimi pesan. Tanyakan langsung saat pasien datang.</p>
            : <Disclosure summary="Pesan untuk pasien yang sudah 18 tahun"><ReadyText name="Pesan pembaruan izin" text={adultText(d.facts, p.fullName)} phone={p.phone} note="Kirim hanya kalau sudah dipastikan nomor ini dipakai pasien sendiri. Kalau belum pasti, tanyakan saat pasien datang." /></Disclosure>)}
          {d.promoWish && <p role="status" className="m-0 max-w-[70ch] text-sm" data-slot="mau-promo">{`Pasien mencentang mau menerima promo saat booking online, ${at(d.promoWish)}. Bacakan teks Pesan promo, lalu catat persetujuannya di tab Persetujuan.`}</p>}
          {overviewParts(role).includes("kunjungan-terakhir") && missing.length > 0 && (
            <p className="m-0 max-w-[70ch] text-sm" data-slot="data-kurang">{`Belum diisi: ${missing.join(", ")}. `}<Link href={`/pasien/${p.id}?bagian=data-diri`} prefetch={false} className="font-medium text-primary underline underline-offset-2">{completes ? "Lengkapi Data" : "Buka Data Diri"}</Link></p>
          )}
        </div>
      )}
    </DetailPage>
  );
}

export default function Page(props: Props) {
  return (
    <Suspense fallback={<section className="grid w-full min-w-0 gap-4"><LoadingList label="Memuat profil pasien" record /></section>}>
      <Body {...props} />
    </Suspense>
  );
}
