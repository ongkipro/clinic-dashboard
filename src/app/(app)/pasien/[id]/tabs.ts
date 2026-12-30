// Profil Pasien 360° tabs (HYG-AUDIT-34, PR-49, 19:76): Kunjungan, Rekam Medis, Resep, Paket & Saldo, Tagihan and Komunikasi
// from readers that already exist, each only for the roles its reader admits (07 role cells; the database decides again).
// - Kunjungan: visits under visits_read (scheduling readers at their branches; step states only, no clinical field).
// - Rencana: patient_plans (0499), doctor, BC and front office at the active branch, one audited read (rencana-part.tsx).
// - Rutinitas di Rumah: patient_routine (0512), doctor and BC (rutinitas-part.tsx).
// - Rekam Medis: examination ids under examinations_read (doctor, facility head, records officer at their branches); the content of
//   the latest signed records at the active branch only through record_get (one audited clinical read each).
// - Tindakan yang dilakukan: patient_treatment_records (0238), the record readers at the active branch, one audited read.
// - Resep: signed prescription ids under prescriptions_read (a draft is the prescriber's work in progress on the examination sheet,
//   never opened here); the items only through prescription_get (one audited clinical read each).
// - Paket & Saldo: package_patient_get (kasir readers; the balance is part of it).
// - Tagihan: every issued or voided bill, newest first (kasir_invoice_search, 0555): owner and finance of all branches, manager and FO/cashier of theirs.
// - Sudah dibayar, belum dikerjakan: patient_paid_not_done (0226), the same four money readers.
// - Komunikasi: conversation headers under conversations_read (inbox readers), no message body and no contact number, and Riwayat hubungan (patient_history, 0545) beside it.
// Every definer read runs under its own savepoint: a refusal leaves that tab "unavailable" and the profile still renders.
// Merge cluster (PR-85, T-042, 0067): a merge never re-points rows, and a duplicate opens its survivor, so every tab reads the
// survivor with its active duplicates (patient_cluster's rule, read under patient_merges_read: the 13 identity readers).
// - Riwayat Akses: patient_access_log (0580), owner and facility head (akses-part.tsx). Surat: letter_list (0075), the readers of letters (surat-part.tsx).
// The page shows one tab at a time (profileTabs, ?bagian=) and reads only that tab, so an audited clinical read is one the user opened.
import type pg from "pg";
import type { Role } from "../../../../auth/policy";
import { CommandError } from "../../../../lib/command";
import { formatPhone } from "../../../../lib/phone";
import { FOUND_SHOWN } from "../../../../modules/cashier/kasir/found";
import { findInvoices } from "../../../../modules/cashier/kasir/kasir";
import { type PaidNotDone, paidNotDone, profileSections } from "../../../../modules/patients/profile";
import { maskPhone } from "../../../../modules/patients/search/search";
import { PLAN_READERS } from "../../../../modules/clinical/plans/plans";
import { WISH_READERS } from "../../../../modules/patients/contact/contact";
import { MAIN_DOCTOR_READERS } from "../../../../modules/clinical/doctors/doctors";
import { ROUTINE_READERS } from "../../../../modules/clinical/routine/routine";
import { PROGRESS_READERS } from "../../../../modules/clinical/progress/progress";
import { ACCESS_LOG_READERS } from "../../../../modules/audit/access-check";
import { getRecord } from "../../../../modules/clinical/records/records";
import { patientPackages, type PatientPackages } from "../../../../modules/packages/packages";
import { patientTreatments, type TreatmentRecord } from "../../../../modules/treatment/record";
import { getPrescription } from "../../../../modules/pharmacy/pharmacy";
import { LETTER_READERS } from "../../templat/labels";

export const VISIT_READERS = ["owner", "admin_pusat", "manager", "fo_cashier", "central_cs", "bc", "doctor", "nurse", "therapist"];
export const RECORD_READERS = ["doctor", "facility_head", "records_officer"];
export const RX_READERS = ["pharmacist", "doctor", "facility_head", "records_officer"];
export const MONEY_READERS = ["owner", "manager", "fo_cashier", "finance"];
// Voucher pasien (q-market-5): patient_vouchers; Diajak oleh (q-market-7): referral_of. The database decides again.
export const VOUCHER_READERS: readonly string[] = ["owner", "manager", "fo_cashier", "finance", "auditor"];
export const REFERRAL_READERS: readonly string[] = ["owner", "manager", "fo_cashier", "central_cs"];
// Tautan Halaman Pasien (VF-3): patient_page_make, _end and _status (0507).
export const PAGE_MAKERS: readonly string[] = ["fo_cashier", "central_cs", "bc", "manager"];
export const INBOX = ["owner", "central_cs", "manager", "fo_cashier", "bc"];
// Ganti BC Pembimbing (HYG-AUDIT-44): the manager only (guiding_bc_manage_plans / guiding_bc_replace decide again).
export const GUIDING_MANAGERS = ["manager"];
// Salinan Rekam Medis (PR-49): the roles record_copy_actor admits (0158, 07 clinical-content rule); the database decides again.
export const RECORD_COPIERS = ["doctor", "records_officer", "facility_head"];
// ◐ "Patient identity" in 07: contact data masked (DEC-138 (7)).
export const CONTACT_MASKED = ["admin_pusat", "central_cs", "bc", "nurse", "therapist", "pharmacist", "finance"];
// How many records / prescriptions open their content on the profile (each is one audited read).
const OPENED = 3;

export const SECTION: Record<string, string> = {
  ringkasan: "Ringkasan", "data-diri": "Data Diri", surat: "Surat", "riwayat-akses": "Riwayat Akses", "catatan-layanan": "Catatan Layanan", wali: "Wali", "halaman-pasien": "Halaman Pasien", sumber: "Sumber pasien", "diajak-oleh": "Diajak oleh", voucher: "Voucher", "dokter-utama": "Dokter utama", "bc-pendamping": "BC Pembimbing", kunjungan: "Kunjungan", rencana: "Rencana", rutinitas: "Rutinitas di Rumah", "rekam-medis": "Rekam Medis", tindakan: "Tindakan yang dilakukan", resep: "Resep",
  salinan: "Salinan Rekam Medis", foto: "Foto & Dokumen", "paket-saldo": "Paket & Saldo", "belum-dikerjakan": "Sudah dibayar, belum dikerjakan", tagihan: "Tagihan", persetujuan: "Persetujuan", komunikasi: "Komunikasi",
};
// The tabs in order, each with the sections that are read together. A tab with one section for the role is named after that section.
const GROUPS: { label: string; sections: string[] }[] = [
  { label: "Ringkasan", sections: ["ringkasan", "dokter-utama", "catatan-layanan", "bc-pendamping"] },
  { label: "Kunjungan", sections: ["kunjungan"] },
  { label: "Rencana", sections: ["rencana", "rutinitas"] },
  { label: "Rekam Medis", sections: ["rekam-medis", "tindakan", "resep", "surat", "salinan"] },
  { label: "Foto & Dokumen", sections: ["foto"] },
  { label: "Paket & Tagihan", sections: ["paket-saldo", "belum-dikerjakan", "tagihan", "voucher"] },
  { label: "Persetujuan", sections: ["persetujuan"] },
  { label: "Komunikasi", sections: ["komunikasi"] },
  { label: "Data Diri", sections: ["data-diri", "wali", "halaman-pasien", "sumber", "diajak-oleh"] },
  { label: "Riwayat Akses", sections: ["riwayat-akses"] },
];
// What the first tab shows (AU-front-5): who treats sees skin, treatments, plan and photos; the desk what is unpaid, the package and
// the last visits, so that opening a profile at the desk stays no clinical read: the plan is one press away in its own tab. Every card comes from a
// reader that already admitted the role on another tab or page, so nobody sees more here. A role with none of them opens on Data Diri.
export const NURSES: readonly string[] = ["nurse", "therapist"];
export const CAUTION_READERS: readonly string[] = ["bc", "doctor", "nurse", "therapist", "pharmacist", "facility_head"]; // patient_cautions
const OVERVIEW: [string, readonly string[]][] = [
  ["paket-tagihan", MONEY_READERS],
  ["tindakan-terakhir", [...PROGRESS_READERS, ...NURSES]],
  ["rencana-ringkas", ["doctor", "bc", ...NURSES]],
  ["foto-terakhir", [...PROGRESS_READERS, ...NURSES]],
  ["kunjungan-terakhir", ["owner", "manager", "fo_cashier", "central_cs"]],
];
export const overviewParts = (role: string): string[] => OVERVIEW.filter(([, roles]) => roles.includes(role)).map(([id]) => id);
export type ProfileTab = { id: string; label: string; sections: string[] };
export function profileTabs(role: Role): ProfileTab[] {
  const own: string[] = [
    ...profileSections(role), "data-diri", ...(ACCESS_LOG_READERS.includes(role) ? ["riwayat-akses"] : []), ...(LETTER_READERS.has(role) ? ["surat"] : []),
    // Tagihan and "Sudah dibayar, belum dikerjakan" (07 "Cashier & receipts") and Komunikasi (07 "WhatsApp inbox") only for their readers.
    ...(MONEY_READERS.includes(role) ? ["belum-dikerjakan", "tagihan"] : []), ...(INBOX.includes(role) ? ["komunikasi"] : []),
    ...(VOUCHER_READERS.includes(role) ? ["voucher"] : []), ...(REFERRAL_READERS.includes(role) ? ["sumber", "diajak-oleh"] : []),
    ...(WISH_READERS.includes(role) ? ["catatan-layanan"] : []), ...(MAIN_DOCTOR_READERS.includes(role) ? ["dokter-utama"] : []), ...(GUIDING_MANAGERS.includes(role) ? ["bc-pendamping"] : []), ...(PAGE_MAKERS.includes(role) ? ["halaman-pasien"] : []), ...(RECORD_COPIERS.includes(role) ? ["salinan"] : []),
    ...(RECORD_READERS.includes(role) ? ["tindakan"] : []), ...(PLAN_READERS.includes(role) ? ["rencana"] : []), ...(ROUTINE_READERS.includes(role) ? ["rutinitas"] : []),
  ];
  const [first, ...rest] = GROUPS;
  const civil = GROUPS.find((g) => g.sections[0] === "data-diri")!;
  const groups = overviewParts(role).length > 0 ? GROUPS : [{ ...first, sections: ["ringkasan", ...civil.sections, ...first.sections.slice(1)] }, ...rest.filter((g) => g !== civil)];
  return groups.map((g) => ({ ...g, sections: g.sections.filter((s) => own.includes(s)) })).filter((g) => g.sections.length > 0)
    .map((g) => ({ id: g.sections[0], label: g.sections.length > 1 ? g.label : SECTION[g.sections[0]], sections: g.sections }));
}
// ?bagian= names any section; the tab that holds it opens. Anything else opens the overview.
export const tabOf = (tabs: ProfileTab[], section: string | undefined): ProfileTab => tabs.find((t) => t.sections.includes(section ?? "")) ?? tabs[0];

// The contact data a role sees (07 "Patient identity" ◐ → masked phone, hidden address; DEC-138 (7)).
export function contactView(role: string, phone: string | null, address: string | null = null): { phone: string; address: string } {
  const masked = CONTACT_MASKED.includes(role);
  return {
    phone: (phone && (masked ? maskPhone(phone) : formatPhone(phone))) || "Belum dicatat",
    address: address ? (masked ? "Disembunyikan untuk peran Anda" : address) : "Belum dicatat",
  };
}

export type PageInfo = { total: number; current: number; count: number };
export type TabPages = { visits?: number; records?: number; prescriptions?: number };
export const PAGE_SIZE = 20;
export const parsePage = (v: string | string[] | undefined): number =>
  typeof v === "string" && /^\d{1,4}$/.test(v) ? Math.max(1, Number(v)) : 1;
export function pageRangeText(page: PageInfo, shown: number): string | undefined {
  if (page.count <= 1 || shown === 0) return undefined;
  const from = (page.current - 1) * PAGE_SIZE + 1;
  return `Baris ${from} sampai ${from + shown - 1} dari ${page.total}.`;
}
function clampPage(total: number, requested: number | undefined): PageInfo {
  const count = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const n = typeof requested === "number" && Number.isInteger(requested) && requested >= 1 ? requested : 1;
  return { total, current: Math.min(count, n), count };
}

export type Tab<T> = { kind: "none" } | { kind: "unavailable" } | { kind: "ok"; data: T; page?: PageInfo; total?: number };
export type VisitRow = { id: string; checkedInAt: string; branch: string; kind: "booked" | "walk_in"; closed: boolean; /** Batalkan Kedatangan (0667): the patient was not here */ cancelled: boolean };
export type RecordRow = {
  id: string; visitId: string; branch: string; activeBranch: boolean; state: "draft" | "signed" | "unfinished"; at: string;
  // addenda (0169): the signed addenda under the record, oldest first (text shown after the summary).
  summary: { assessment: string | null; icd10: string[]; plan: string | null; addenda: string[] } | null;
};
export type RxRow = { id: string; branch: string; activeBranch: boolean; state: "draft" | "signed"; at: string; items: { name: string; quantity: number; signa: string }[] | null };
export type InvoiceRow = { id: string; number: string | null; state: "issued" | "void"; at: string; branch: string; total: number; outstanding: number };
export type ConversationRow = { id: string; state: string; branch: string | null; lastInboundAt: string | null; windowOpen: boolean };
export type Tabs = {
  visits: Tab<VisitRow[]>; records: Tab<RecordRow[]>; treatments: Tab<TreatmentRecord[]>; prescriptions: Tab<RxRow[]>; packages: Tab<PatientPackages>; paidNotDone: Tab<PaidNotDone[]>;
  invoices: Tab<{ scope: "tenant" | "branch"; rows: InvoiceRow[]; capped: boolean }>; conversations: Tab<ConversationRow[]>;
};

const iso = (d: unknown) => new Date(d as string).toISOString();
// A definer read under its own savepoint: a CommandError (refusal, suspended tenant, no active branch) becomes "unavailable".
export async function guarded<T>(db: pg.ClientBase, name: string, fn: () => Promise<T>): Promise<Tab<T>> {
  await db.query(`savepoint ${name}`);
  try {
    const data = await fn();
    await db.query(`release savepoint ${name}`);
    return { kind: "ok", data };
  } catch (e) {
    await db.query(`rollback to savepoint ${name}`);
    if (e instanceof CommandError) return { kind: "unavailable" };
    throw e;
  }
}

// `show`: the sections to read; one left out answers "none" and must not be rendered.
export async function loadTabs(db: pg.ClientBase, role: string, patientId: string, activeBranch: string | null, show?: readonly string[], pages?: TabPages): Promise<Tabs> {
  const has = (roles: string[], section: string) => roles.includes(role) && (!show || show.includes(section));
  const cluster = (await db.query<{ ids: string[] }>(
    `select array[$1::uuid] || coalesce(array(select m.merged_id from patient_merges m where m.survivor_id = $1 and m.undone_at is null
                                             order by m.merged_at, m.id), '{}') as ids`, [patientId])).rows[0].ids;

  let visits: Tab<VisitRow[]> = { kind: "none" };
  if (has(VISIT_READERS, "kunjungan")) {
    const total = Number((await db.query(
      `select count(*)::int as n from visits v join branches b on b.tenant_id = v.tenant_id and b.id = v.branch_id
        where v.patient_id = any($1::uuid[])`, [cluster])).rows[0].n);
    const page = clampPage(total, pages?.visits);
    const rows = (await db.query(
      `select v.id, v.checked_in_at, v.kind, v.closed_at is not null as closed, v.cancel_reason is not null as cancelled, b.name as branch
         from visits v join branches b on b.tenant_id = v.tenant_id and b.id = v.branch_id
        where v.patient_id = any($1::uuid[]) order by v.checked_in_at desc, v.id limit $2 offset $3`,
      [cluster, PAGE_SIZE, (page.current - 1) * PAGE_SIZE])).rows;
    visits = { kind: "ok", page, data: rows.map((r) => ({ id: r.id, checkedInAt: iso(r.checked_in_at), branch: r.branch, kind: r.kind, closed: r.closed, cancelled: r.cancelled })) };
  }

  // Count records and prescriptions first so audited content opens only when BOTH stand on page 1.
  const recPage = has(RECORD_READERS, "rekam-medis")
    ? clampPage(Number((await db.query(
        `select count(*)::int as n from examinations e join branches b on b.tenant_id = e.tenant_id and b.id = e.branch_id
          where e.patient_id = any($1::uuid[])`, [cluster])).rows[0].n), pages?.records)
    : null;
  const rxPage = has(RX_READERS, "resep")
    ? clampPage(Number((await db.query(
        `select count(*)::int as n from prescriptions p join branches b on b.tenant_id = p.tenant_id and b.id = p.branch_id
          where p.patient_id = any($1::uuid[]) and p.state = 'signed'`, [cluster])).rows[0].n), pages?.prescriptions)
    : null;
  const openClinical = (recPage?.current ?? 1) === 1 && (rxPage?.current ?? 1) === 1;

  let records: Tab<RecordRow[]> = { kind: "none" };
  if (recPage) {
    const rows = (await db.query(
      `select e.id, e.visit_id, e.branch_id, e.state, coalesce(e.signed_at, e.created_at) as at, b.name as branch
         from examinations e join branches b on b.tenant_id = e.tenant_id and b.id = e.branch_id
        where e.patient_id = any($1::uuid[]) order by coalesce(e.signed_at, e.created_at) desc, e.id limit $2 offset $3`,
      [cluster, PAGE_SIZE, (recPage.current - 1) * PAGE_SIZE])).rows;
    const out: RecordRow[] = [];
    let opened = 0;
    for (const r of rows) {
      const here = r.branch_id === activeBranch;
      let summary: RecordRow["summary"] = null;
      if (openClinical && here && r.state === "signed" && opened < OPENED) {
        opened++;
        const rec = await guarded(db, "profile_record", () => getRecord(db, r.id));
        if (rec.kind === "ok") summary = { assessment: rec.data.current.assessment, icd10: rec.data.current.icd10_codes ?? [], plan: rec.data.current.plan_note,
          addenda: (rec.data.addenda ?? []).map((a) => `${a.body} (${a.author_name}, ${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(a.created_at))})`) };
      }
      out.push({ id: r.id, visitId: r.visit_id, branch: r.branch, activeBranch: here, state: r.state, at: iso(r.at), summary });
    }
    records = { kind: "ok", page: recPage, data: out };
  }

  const treatments: Tab<TreatmentRecord[]> = has(RECORD_READERS, "tindakan") ? await guarded(db, "profile_treatments", () => patientTreatments(db, patientId)) : { kind: "none" };

  let prescriptions: Tab<RxRow[]> = { kind: "none" };
  if (rxPage) {
    const rows = (await db.query(
      `select p.id, p.branch_id, p.state, coalesce(p.signed_at, p.created_at) as at, b.name as branch
         from prescriptions p join branches b on b.tenant_id = p.tenant_id and b.id = p.branch_id
        where p.patient_id = any($1::uuid[]) and p.state = 'signed' order by coalesce(p.signed_at, p.created_at) desc, p.id limit $2 offset $3`,
      [cluster, PAGE_SIZE, (rxPage.current - 1) * PAGE_SIZE])).rows;
    const out: RxRow[] = [];
    let opened = 0;
    for (const r of rows) {
      const here = r.branch_id === activeBranch;
      let items: RxRow["items"] = null;
      if (openClinical && here && opened < OPENED) {
        opened++;
        const rx = await guarded(db, "profile_rx", () => getPrescription(db, r.id));
        if (rx.kind === "ok") items = rx.data.items.map((i) => ({ name: i.item.name, quantity: Number(i.quantity), signa: i.signa }));
      }
      out.push({ id: r.id, branch: r.branch, activeBranch: here, state: r.state, at: iso(r.at), items });
    }
    prescriptions = { kind: "ok", page: rxPage, data: out };
  }

  const packages: Tab<PatientPackages> = has(MONEY_READERS, "paket-saldo")
    ? await guarded(db, "profile_packages", async () => (await patientPackages(db, patientId)) as PatientPackages)
    : { kind: "none" };

  const paidOpen: Tabs["paidNotDone"] = has(MONEY_READERS, "belum-dikerjakan") ? await guarded(db, "profile_paid_open", () => paidNotDone(db, patientId)) : { kind: "none" };

  let invoices: Tabs["invoices"] = { kind: "none" };
  if (has(MONEY_READERS, "tagihan")) {
    invoices = await guarded(db, "profile_invoices", async () => {
      const found = await findInvoices(db, { patientId });
      return { scope: role === "owner" || role === "finance" ? "tenant" as const : "branch" as const, capped: found.length > FOUND_SHOWN, rows: found.slice(0, FOUND_SHOWN).map((x) => ({
        id: x.id, number: x.number, state: x.state as "issued" | "void", at: x.issued_at!, branch: x.branch, total: Number(x.total), outstanding: x.state === "void" ? 0 : Number(x.outstanding) })) };
    });
  }

  let conversations: Tab<ConversationRow[]> = { kind: "none" };
  if (has(INBOX, "komunikasi")) {
    const total = Number((await db.query(`select count(*)::int as n from conversations c where c.patient_id = any($1::uuid[])`, [cluster])).rows[0].n);
    const rows = (await db.query(
      `select c.id, c.state, b.name as branch, c.last_inbound_at, coalesce(c.window_expires_at > clock_timestamp(), false) as open
         from conversations c left join branches b on b.tenant_id = c.tenant_id and b.id = c.branch_id
        where c.patient_id = any($1::uuid[]) order by c.last_inbound_at desc nulls last, c.id limit 10`, [cluster])).rows;
    conversations = { kind: "ok", total, data: rows.map((r) => ({ id: r.id, state: r.state, branch: r.branch ?? null, lastInboundAt: r.last_inbound_at ? iso(r.last_inbound_at) : null, windowOpen: r.open })) };
  }

  return { visits, records, treatments, prescriptions, packages, paidNotDone: paidOpen, invoices, conversations };
}
