// Profil Pasien 360° tabs (HYG-AUDIT-34, PR-49, 19:76): Kunjungan, Rekam Medis, Resep, Paket & Saldo, Tagihan and Komunikasi
// from readers that already exist, each only for the roles its reader admits (07 role cells; the database decides again).
// - Kunjungan: visits under visits_read (scheduling readers at their branches; step states only, no clinical field).
// - Rekam Medis: examination ids under examinations_read (doctor, facility head, records officer at their branches); the content of
//   the latest signed records at the active branch only through record_get (one audited clinical read each).
// - Resep: signed prescription ids under prescriptions_read (a draft is the prescriber's work in progress on the examination sheet,
//   never opened here); the items only through prescription_get (one audited clinical read each).
// - Paket & Saldo: package_patient_get (kasir readers; the balance is part of it).
// - Tagihan: owner and finance read the invoices under invoices_read (tenant-wide) with the outstanding from kasir_invoice_get;
//   manager and FO/cashier the unpaid invoices of their active branch from kasir_queue.
// - Komunikasi: conversation headers under conversations_read (inbox readers); no message body, no contact number.
// Every definer read runs under its own savepoint: a refusal leaves that tab "unavailable" and the profile still renders.
// Merge cluster (PR-85, T-042, 0067): a merge never re-points rows, and a duplicate opens its survivor, so every tab reads the
// survivor with its active duplicates (patient_cluster's rule, read under patient_merges_read: the 13 identity readers).
import type pg from "pg";
import { CommandError } from "../../../../lib/command";
import { kasirInvoice, kasirQueue } from "../../../../modules/cashier/kasir/kasir";
import { maskPhone } from "../../../../modules/patients/search/search";
import { getRecord } from "../../../../modules/clinical/records/records";
import { patientPackages, type PatientPackages } from "../../../../modules/packages/packages";
import { getPrescription } from "../../../../modules/pharmacy/pharmacy";

export const VISIT_READERS = ["owner", "admin_pusat", "manager", "fo_cashier", "central_cs", "bc", "doctor", "nurse", "therapist"];
export const RECORD_READERS = ["doctor", "facility_head", "records_officer"];
export const RX_READERS = ["pharmacist", "doctor", "facility_head", "records_officer"];
export const MONEY_READERS = ["owner", "manager", "fo_cashier", "finance"];
export const INVOICE_HISTORY = ["owner", "finance"];
export const INBOX = ["owner", "central_cs", "manager", "fo_cashier", "bc"];
// Ganti BC Pendamping (HYG-AUDIT-44): the manager only (guiding_bc_manage_plans / guiding_bc_replace decide again).
export const GUIDING_MANAGERS = ["manager"];
// ◐ "Patient identity" in 07: contact data masked (DEC-138 (7)).
export const CONTACT_MASKED = ["admin_pusat", "central_cs", "bc", "nurse", "therapist", "pharmacist", "finance"];
// How many records / prescriptions open their content on the profile (each is one audited read).
const OPENED = 3;
// kasir_queue returns at most 200 open invoices of a branch (oldest first): at the cap the branch list may miss this patient's.
const QUEUE_CAP = 200;

// "+6281100002009" → "+62 811-0000-2009" (display only).
const grouped = (p: string) => {
  const m = /^\+62(\d{3})(\d{4})(\d{1,5})$/.exec(p);
  return m ? `+62 ${m[1]}-${m[2]}-${m[3]}` : p;
};
// The contact data a role sees (07 "Patient identity" ◐ → masked phone, hidden address; DEC-138 (7)).
export function contactView(role: string, phone: string | null, address: string | null = null): { phone: string; address: string } {
  const masked = CONTACT_MASKED.includes(role);
  return {
    phone: phone ? (masked ? (maskPhone(phone) ?? "—") : grouped(phone)) : "—",
    address: address ? (masked ? "Disembunyikan untuk peran Anda" : address) : "—",
  };
}

export type Tab<T> = { kind: "none" } | { kind: "unavailable" } | { kind: "ok"; data: T };
export type VisitRow = { id: string; checkedInAt: string; branch: string; kind: "booked" | "walk_in"; closed: boolean };
export type RecordRow = {
  id: string; visitId: string; branch: string; activeBranch: boolean; state: "draft" | "signed"; at: string;
  // addenda (0169): the signed addenda under the record, oldest first (text shown after the summary).
  summary: { assessment: string | null; icd10: string[]; plan: string | null; addenda: string[] } | null;
};
export type RxRow = { id: string; branch: string; activeBranch: boolean; state: "draft" | "signed"; at: string; items: { name: string; quantity: number; signa: string }[] | null };
export type InvoiceRow = { id: string; number: string | null; state: "issued" | "void"; at: string; branch: string; total: number; outstanding: number | null };
export type ConversationRow = { id: string; state: string; branch: string | null; lastInboundAt: string | null; windowOpen: boolean };
export type Tabs = {
  visits: Tab<VisitRow[]>; records: Tab<RecordRow[]>; prescriptions: Tab<RxRow[]>; packages: Tab<PatientPackages>;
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

export async function loadTabs(db: pg.ClientBase, role: string, patientId: string, activeBranch: string | null): Promise<Tabs> {
  const has = (roles: string[]) => roles.includes(role);
  const cluster = (await db.query<{ ids: string[] }>(
    `select array[$1::uuid] || coalesce(array(select m.merged_id from patient_merges m where m.survivor_id = $1 and m.undone_at is null
                                             order by m.merged_at, m.id), '{}') as ids`, [patientId])).rows[0].ids;
  const mine = (id: string | null | undefined) => !!id && cluster.includes(id);
  const visits: Tab<VisitRow[]> = has(VISIT_READERS)
    ? { kind: "ok", data: (await db.query(
        `select v.id, v.checked_in_at, v.kind, v.closed_at is not null as closed, b.name as branch
           from visits v join branches b on b.tenant_id = v.tenant_id and b.id = v.branch_id
          where v.patient_id = any($1::uuid[]) order by v.checked_in_at desc, v.id limit 20`, [cluster])).rows
        .map((r) => ({ id: r.id, checkedInAt: iso(r.checked_in_at), branch: r.branch, kind: r.kind, closed: r.closed })) }
    : { kind: "none" };

  let records: Tab<RecordRow[]> = { kind: "none" };
  if (has(RECORD_READERS)) {
    const rows = (await db.query(
      `select e.id, e.visit_id, e.branch_id, e.state, coalesce(e.signed_at, e.created_at) as at, b.name as branch
         from examinations e join branches b on b.tenant_id = e.tenant_id and b.id = e.branch_id
        where e.patient_id = any($1::uuid[]) order by coalesce(e.signed_at, e.created_at) desc, e.id limit 20`, [cluster])).rows;
    const out: RecordRow[] = [];
    let opened = 0;
    for (const r of rows) {
      const here = r.branch_id === activeBranch;
      let summary: RecordRow["summary"] = null;
      if (here && r.state === "signed" && opened < OPENED) {
        opened++;
        const rec = await guarded(db, "profile_record", () => getRecord(db, r.id));
        if (rec.kind === "ok") summary = { assessment: rec.data.current.assessment, icd10: rec.data.current.icd10_codes ?? [], plan: rec.data.current.plan_note,
          addenda: (rec.data.addenda ?? []).map((a) => `${a.body} (${a.author_name}, ${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(a.created_at))})`) };
      }
      out.push({ id: r.id, visitId: r.visit_id, branch: r.branch, activeBranch: here, state: r.state, at: iso(r.at), summary });
    }
    records = { kind: "ok", data: out };
  }

  let prescriptions: Tab<RxRow[]> = { kind: "none" };
  if (has(RX_READERS)) {
    const rows = (await db.query(
      `select p.id, p.branch_id, p.state, coalesce(p.signed_at, p.created_at) as at, b.name as branch
         from prescriptions p join branches b on b.tenant_id = p.tenant_id and b.id = p.branch_id
        where p.patient_id = any($1::uuid[]) and p.state = 'signed' order by coalesce(p.signed_at, p.created_at) desc, p.id limit 20`, [cluster])).rows;
    const out: RxRow[] = [];
    let opened = 0;
    for (const r of rows) {
      const here = r.branch_id === activeBranch;
      let items: RxRow["items"] = null;
      if (here && opened < OPENED) {
        opened++;
        const rx = await guarded(db, "profile_rx", () => getPrescription(db, r.id));
        if (rx.kind === "ok") items = rx.data.items.map((i) => ({ name: i.item.name, quantity: Number(i.quantity), signa: i.signa }));
      }
      out.push({ id: r.id, branch: r.branch, activeBranch: here, state: r.state, at: iso(r.at), items });
    }
    prescriptions = { kind: "ok", data: out };
  }

  const packages: Tab<PatientPackages> = has(MONEY_READERS)
    ? await guarded(db, "profile_packages", async () => (await patientPackages(db, patientId)) as PatientPackages)
    : { kind: "none" };

  let invoices: Tabs["invoices"] = { kind: "none" };
  if (has(INVOICE_HISTORY)) {
    const rows = (await db.query(
      `select i.id, i.number, i.state, i.issued_at, b.name as branch,
              (select coalesce(sum(l.line_total), 0) from invoice_lines l where l.tenant_id = i.tenant_id and l.invoice_id = i.id)::bigint as total
         from invoices i join branches b on b.tenant_id = i.tenant_id and b.id = i.branch_id
        where i.patient_id = any($1::uuid[]) and i.state in ('issued','void') order by i.issued_at desc, i.id limit 20`, [cluster])).rows;
    // The outstanding amount per issued invoice from kasir_invoice_get (kasir_reader admits owner and finance tenant-wide); null
    // when that reader refuses, and the page then says to check Kasir.
    const out: InvoiceRow[] = [];
    for (const r of rows) {
      const k = r.state === "issued" ? await guarded(db, "profile_invoice", () => kasirInvoice(db, r.id)) : null;
      out.push({ id: r.id, number: r.number, state: r.state, at: iso(r.issued_at), branch: r.branch, total: Number(r.total),
        outstanding: r.state === "void" ? 0 : k?.kind === "ok" ? Number(k.data.outstanding) : null });
    }
    invoices = { kind: "ok", data: { scope: "tenant", rows: out, capped: false } };
  } else if (has(MONEY_READERS)) {
    invoices = activeBranch
      ? await guarded(db, "profile_invoices", async () => {
          const q = await kasirQueue(db, activeBranch);
          return { scope: "branch" as const, capped: q.open.length >= QUEUE_CAP, rows: q.open.filter((x) => mine(x.patient?.id) && x.issued_at).map((x) => ({
            id: x.id, number: x.number, state: x.state as "issued", at: x.issued_at!, branch: q.branch.name, total: Number(x.total), outstanding: Number(x.outstanding) })) };
        })
      : { kind: "unavailable" };
  }

  const conversations: Tab<ConversationRow[]> = has(INBOX)
    ? { kind: "ok", data: (await db.query(
        `select c.id, c.state, b.name as branch, c.last_inbound_at, coalesce(c.window_expires_at > clock_timestamp(), false) as open
           from conversations c left join branches b on b.tenant_id = c.tenant_id and b.id = c.branch_id
          where c.patient_id = any($1::uuid[]) order by c.last_inbound_at desc nulls last, c.id limit 10`, [cluster])).rows
        .map((r) => ({ id: r.id, state: r.state, branch: r.branch ?? null, lastInboundAt: r.last_inbound_at ? iso(r.last_inbound_at) : null, windowOpen: r.open })) }
    : { kind: "none" };

  return { visits, records, prescriptions, packages, invoices, conversations };
}
