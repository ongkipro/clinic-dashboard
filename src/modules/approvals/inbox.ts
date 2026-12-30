// Persetujuan inbox (PR-44, UX-26): one list of every waiting approval the acting role
// may read (approvals_read RLS), filtered by type, and the detail with requester, reason
// and impact. Deciding goes through decideApproval (T-011), which enforces the rules;
// `blocked` only decides which buttons the screen offers.
import type pg from "pg";
import type { Role } from "../../auth/policy";
import type { Approval } from "./approvals";
import { DESK_TYPES, queueOrder } from "./desk";

// Mirror of the approval_types registry (platform table; clinic_app has no grant on it).
// tests/approvals/inbox.test.ts keeps it equal to the database rows; a task that adds a
// type adds it to the migration and here.
export const APPROVAL_TYPES: Record<string, { label: string; approverRoles: readonly Role[] }> = {
  refund_exception: { label: "Refund", approverRoles: ["owner", "manager"] }, // a manager only where SET-11 allows (T-078)
  write_off: { label: "Hapus piutang", approverRoles: ["owner"] },
  attribution_correction: { label: "Koreksi atribusi staf", approverRoles: ["owner", "manager"] },
  commission_batch: { label: "Batch komisi", approverRoles: ["owner"] },
  pay_sheet: { label: "Rekap Bayaran", approverRoles: ["owner"] }, // 0500 (PF-2)
  stock_adjustment: { label: "Penyesuaian stok", approverRoles: ["owner", "manager"] },
  disposal: { label: "Pemusnahan", approverRoles: ["owner", "manager"] },
  setting_change_owner: { label: "Perubahan pengaturan", approverRoles: ["owner"] },
  // The owner decides clinical drafts only while the tenant has no facility head (DEC-031 D2).
  setting_change_fh: { label: "Perubahan pengaturan klinis", approverRoles: ["facility_head", "owner"] },
  // T-033 (DEC-046): a clinical catalog change; any facility head of the tenant, the owner only as fallback.
  catalog_clinical_review: { label: "Review klinis katalog", approverRoles: ["facility_head", "owner"] },
  // T-034 (DEC-047 (2)): a BHP recipe change; any pharmacist of the tenant, the facility head or the
  // owner only while no pharmacist other than the requester could.
  catalog_materials_review: { label: "Review bahan (BHP) katalog", approverRoles: ["pharmacist", "facility_head", "owner"] },
  // T-053 (PR-13): a correction of a signed record more than 48 h after signing; never the requesting doctor.
  record_late_correction: { label: "Koreksi rekam medis", approverRoles: ["records_officer", "facility_head"] },
  // T-072 (PR-19, SET-43): a manager decides on the invoice's issue day (when SET-43 allows), afterwards the owner.
  invoice_void: { label: "Pembatalan tagihan", approverRoles: ["owner", "manager"] },
  // T-080 (PR-72, SET-12): a manager decides only within the manager limit, otherwise the owner.
  manual_discount: { label: "Diskon manual", approverRoles: ["owner", "manager"] },
  // T-085 (PR-19, SET-13): a cash variance; a manager decides only within SET-13 (frozen on the count), above it the owner.
  cash_shift_variance: { label: "Selisih kas", approverRoles: ["owner", "manager"] },
  // 0273 (rulebook 86, SET-13): petty cash counted different from its balance; a manager within SET-13, never who counted.
  petty_cash_variance: { label: "Selisih kas kecil", approverRoles: ["owner", "manager"] },
  // 0356: the method of a payment recorded wrong, in a shift still open; never the cashier who took it.
  payment_method_correction: { label: "Koreksi metode pembayaran", approverRoles: ["owner", "manager"] },
  // 0490: a whole receipt taken back in its own shift; never the cashier who took it.
  payment_cancel: { label: "Batalkan pembayaran", approverRoles: ["owner", "manager"] },
  // 0196 (SET-43 "PO perlu owner mulai"): a PO at or above the limit; the owner only.
  purchase_order: { label: "Pembelian (PO)", approverRoles: ["owner"] },
  // 0234 (BILLING-PO-BYPASS): goods received without an order at or above the same limit; paid only after the owner approved.
  goods_receipt: { label: "Penerimaan tanpa PO", approverRoles: ["owner"] },
  // 0247 (LEDGER-10, SET-43): goods lost in a transfer from the second-approval limit; from the owner's limit, or on the special list, the owner only.
  transfer_loss: { label: "Kehilangan barang transfer", approverRoles: ["owner", "manager"] },
  // P19 (rulebook 33): after a merge was undone, what one patient used of the other's money; the owner only.
  merge_shortage: { label: "Kekurangan saldo pasien", approverRoles: ["owner"] },
  // 0256 (rulebook 81): a supplier credit that will never come; every one, whatever the amount.
  supplier_write_off: { label: "Hapus tagihan ke pemasok", approverRoles: ["owner"] },
  // 0256 (rulebook 88): a product handed over without a bill that finance says was given free or lost.
  handover_settlement: { label: "Produk diberikan gratis atau hilang", approverRoles: ["owner"] },
};
// Types the owner decides only while no facility head other than the requester could (DEC-031 D2,
// DEC-046 (1)).
const OWNER_FALLBACK_TYPES = ["setting_change_fh", "catalog_clinical_review"];

// Approval types whose decision also applies a waiting draft (settings, T-017): the
// detail decides them through their module so both happen in one transaction.
export const SETTING_DRAFT_TYPES = new Set(["setting_change_owner", "setting_change_fh"]);

// Integer rupiah as shown on screen (Rp1.250.000).
export const rupiah = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(n)}`;

// 19 §2.14: who opens Persetujuan. A requester outside these roles reads its own
// requests through RLS but has no inbox screen.
export const INBOX_READERS: readonly Role[] = ["owner", "manager", "facility_head", "records_officer", "pharmacist"];

export type InboxRow = {
  id: string;
  type: string;
  typeLabel: string;
  state: Approval["state"];
  requestedAt: Date;
  requesterName: string | null; // null when the acting role may not read staff names (records officer)
  requestedAs: Role;
  reason: string | null;
  amountRupiah: number | null;
  branchId: string | null;
  branchName: string | null;
  subjectKind: string;
  own: boolean; // asked by the acting staff member, who never decides it
};

export type InboxDetail = InboxRow & {
  decidedAt: Date | null;
  deciderName: string | null;
  decidedAs: Role | null;
  decisionReason: string | null;
  ownerSelf: boolean;
  approverRoles: readonly Role[];
  alone: boolean; // the only owner answers their own request (question 51, approval_owner_alone): a reason is required and it is marked
  // Why the screen offers no Setujui/Tolak (UX-26 copy), or null when it does.
  blocked: "own-request" | "own-transfer" | "not-approver" | "decided" | null;
};

const SELECT = `
  select a.id, a.type, a.state, a.requested_at, a.requested_as, a.request_reason, a.amount_rupiah, a.subject_kind,
         a.requested_by, a.branch_id, a.decided_at, a.decided_as, a.decision_reason, a.owner_self, a.requested_by = app_staff_id() as own,
         rs.display_name as requester_name, ds.display_name as decider_name, b.name as branch_name
    from approvals a
    left join staff rs on rs.tenant_id = a.tenant_id and rs.id = a.requested_by
    left join staff ds on ds.tenant_id = a.tenant_id and ds.id = a.decided_by
    left join branches b on b.tenant_id = a.tenant_id and b.id = a.branch_id`;

type Raw = Record<string, unknown>;
const row = (r: Raw): InboxRow => ({
  id: r.id as string,
  type: r.type as string,
  typeLabel: APPROVAL_TYPES[r.type as string]?.label ?? (r.type as string),
  state: r.state as Approval["state"],
  requestedAt: r.requested_at as Date,
  requesterName: (r.requester_name as string | null) ?? null,
  requestedAs: r.requested_as as Role,
  reason: (r.request_reason as string | null) ?? null,
  amountRupiah: r.amount_rupiah === null ? null : Number(r.amount_rupiah),
  branchId: (r.branch_id as string | null) ?? null,
  branchName: (r.branch_name as string | null) ?? null,
  subjectKind: r.subject_kind as string,
  own: r.own === true,
});

// The types a role decides (UX-26 "by type"): the inbox lists only these (for example the
// facility head and records officer decide record_late_correction).
export function decidableTypes(role: Role): string[] {
  return Object.entries(APPROVAL_TYPES).filter(([, t]) => t.approverRoles.includes(role)).map(([k]) => k);
}

export const INBOX_LIMIT = 200;

// HYG-AUDIT-59: the waiting late record corrections the role may read (approvals_read RLS), whatever the inbox filter shows. Since
// 0169 none can be approved: Persetujuan names them in one line with the reject path, so none waits unseen. 0 for a role that does
// not decide them.
export async function pendingLateCorrections(db: pg.ClientBase, role: Role): Promise<number> {
  if (!APPROVAL_TYPES.record_late_correction.approverRoles.includes(role)) return 0;
  const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from approvals where state = 'pending' and type = 'record_late_correction'`);
  return rows[0].n;
}

// The waiting approvals a role decides: $1 the types, $2 the role, $3 the types with an owner fallback. One rule for the list and its counts.
const WAITING = `a.state = 'pending' and a.type = any($1::text[])
        and ($2::text <> 'owner' or a.type <> all($3::text[]) or approval_owner_decides_fh(a.id))
        and ($2::text not in ('owner','facility_head') or a.type <> 'catalog_materials_review' or not approval_ph_available(a.id))
        and ($2::text <> 'manager' or a.type <> 'invoice_void' or approval_manager_decides_void(a.id))
        and ($2::text <> 'manager' or a.type <> 'refund_exception' or approval_manager_decides_refund(a.id))
        and ($2::text <> 'manager' or a.type <> 'manual_discount' or approval_manager_decides_discount(a.id))
        and ($2::text <> 'manager' or a.type <> 'cash_shift_variance' or approval_manager_decides_shift(a.id))
        and ($2::text <> 'manager' or a.type <> 'petty_cash_variance' or approval_manager_decides_petty(a.id))
        and ($2::text <> 'manager' or a.type <> 'disposal' or approval_manager_decides_disposal(a.id))
        and (a.type <> 'transfer_loss' or approval_decides_transfer_loss(a.id))`;

// How many wait per type, only the types that have any (the filter of Persetujuan).
export async function inboxCounts(db: pg.ClientBase, role: Role): Promise<Record<string, number>> {
  const { rows } = await db.query<{ type: string; n: number }>(`select a.type, count(*)::int as n from approvals a where ${WAITING} group by a.type`, [decidableTypes(role), role, OWNER_FALLBACK_TYPES]);
  return Object.fromEntries(rows.map((x) => [x.type, x.n]));
}

// Waiting approvals the role decides: what waits at the desk since today first (queueOrder, 0675), then
// oldest first (a queue: the longest wait on top), optionally of one type. An unknown or foreign type lists nothing, never an error.
// `more` says the list stopped at INBOX_LIMIT.
export async function listInbox(db: pg.ClientBase, role: Role, filter: { type?: string; limit?: number } = {}): Promise<{ rows: InboxRow[]; more: boolean }> {
  const limit = filter.limit ?? INBOX_LIMIT;
  const types = decidableTypes(role).filter((t) => !filter.type || t === filter.type);
  const { rows } = await db.query(
    `${SELECT} where ${WAITING}
      order by (a.type = any($5::text[]) and a.requested_at >= date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta') desc, a.requested_at, a.id limit $4`,
    [types, role, OWNER_FALLBACK_TYPES, limit + 1, DESK_TYPES],
  );
  return { rows: rows.slice(0, limit).map(row), more: rows.length > limit };
}

// What was approved or refused in one month (Asia/Jakarta), newest first, of the types the role decides. RLS (approvals_read) gives a manager the own branch only.
export type DecidedRow = InboxRow & { decidedAt: Date; deciderName: string | null; decidedAs: Role | null };
export async function listDecided(db: pg.ClientBase, role: Role, f: { month: string; type?: string; limit?: number }): Promise<{ rows: DecidedRow[]; more: boolean }> {
  const limit = f.limit ?? INBOX_LIMIT;
  const types = decidableTypes(role).filter((t) => !f.type || t === f.type);
  const { rows } = await db.query(
    `${SELECT} where a.state in ('approved','rejected') and a.type = any($1::text[])
        and a.decided_at >= ($2 || '-01')::date::timestamp at time zone 'Asia/Jakarta' and a.decided_at < (($2 || '-01')::date + interval '1 month')::timestamp at time zone 'Asia/Jakarta'
      order by a.decided_at desc, a.id limit $3`,
    [types, f.month, limit + 1],
  );
  return { rows: rows.slice(0, limit).map((r) => ({ ...row(r), decidedAt: r.decided_at as Date, deciderName: (r.decider_name as string | null) ?? null, decidedAs: (r.decided_as as Role | null) ?? null })), more: rows.length > limit };
}

// One approval as the acting staff member sees it; null when it is not readable (TEN-1:
// another tenant's or another branch's approval is not found).
export async function inboxDetail(db: pg.ClientBase, actor: { staffId: string; role: Role }, id: string): Promise<InboxDetail | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const { rows } = await db.query(`${SELECT} where a.id = $1`, [id]);
  const r = rows[0];
  if (!r) return null;
  const alone = r.state === "pending" && r.type === "merge_shortage" && actor.role === "owner" && r.requested_by === actor.staffId && (await db.query(`select approval_owner_alone($1) as ok`, [id])).rows[0].ok === true;
  const blocked =
    r.state !== "pending" ? "decided"
    : alone ? null
    : r.requested_by === actor.staffId ? "own-request"
    : !(APPROVAL_TYPES[r.type]?.approverRoles ?? []).includes(actor.role) ? "not-approver"
    // The owner is only the fallback for clinical drafts (DEC-031 D2).
    : actor.role === "owner" && OWNER_FALLBACK_TYPES.includes(r.type) && !(await db.query(`select approval_owner_decides_fh($1) as ok`, [id])).rows[0].ok ? "not-approver"
    // DEC-047 (2): a pharmacist decides the materials review while one other than the requester could.
    : (actor.role === "owner" || actor.role === "facility_head") && r.type === "catalog_materials_review" && (await db.query(`select approval_ph_available($1) as ok`, [id])).rows[0].ok ? "not-approver"
    // SET-43 (T-072): a manager decides a void on the invoice's issue day only; afterwards it is the owner's.
    : actor.role === "manager" && r.type === "invoice_void" && !(await db.query(`select approval_manager_decides_void($1) as ok`, [id])).rows[0].ok ? "not-approver"
    // SET-11 (T-078): a manager decides a cash refund only where the tenant allows owner_manager.
    : actor.role === "manager" && r.type === "refund_exception" && !(await db.query(`select approval_manager_decides_refund($1) as ok`, [id])).rows[0].ok ? "not-approver"
    : actor.role === "manager" && r.type === "manual_discount" && !(await db.query(`select approval_manager_decides_discount($1) as ok`, [id])).rows[0].ok ? "not-approver"
    : actor.role === "manager" && r.type === "cash_shift_variance" && !(await db.query(`select approval_manager_decides_shift($1) as ok`, [id])).rows[0].ok ? "not-approver"
    : actor.role === "manager" && r.type === "petty_cash_variance" && !(await db.query(`select approval_manager_decides_petty($1) as ok`, [id])).rows[0].ok ? "not-approver" // 0273
    : actor.role === "manager" && r.type === "disposal" && !(await db.query(`select approval_manager_decides_disposal($1) as ok`, [id])).rows[0].ok ? "not-approver" // 0196
    // 0247: nor who sent or received it, the only thing that stops an owner; a manager is stopped too where only the owner may decide
    : r.type === "transfer_loss" && !(await db.query(`select approval_decides_transfer_loss($1) as ok`, [id])).rows[0].ok
      ? (actor.role === "manager" && ((await approvalSubject(db, id)) as { owner_level?: boolean } | null)?.owner_level !== false ? "not-approver" : "own-transfer")
    : null;
  return {
    ...row(r),
    decidedAt: (r.decided_at as Date | null) ?? null,
    deciderName: (r.decider_name as string | null) ?? null,
    decidedAs: (r.decided_as as Role | null) ?? null,
    decisionReason: (r.decision_reason as string | null) ?? null,
    ownerSelf: Boolean(r.owner_self),
    // for "not-approver": who decides instead, so never the role that just may not
    approverRoles: (APPROVAL_TYPES[r.type]?.approverRoles ?? []).filter((x) => blocked !== "not-approver" || x !== actor.role && !(r.type === "catalog_materials_review" && actor.role === "facility_head" && x === "owner")), // while a pharmacist can, the owner may not either
    alone,
    blocked,
  };
}

// The request to decide after `current` (FLOW-01): the next one in the order of listInbox that this person may decide, starting again at
// the first after the last. The decided one has left the list, so its place is found by the order, not by its id. Null when nothing else waits.
export function nextInQueue(rows: (Pick<InboxRow, "id" | "requestedAt" | "own"> & { type?: string })[], current: { id: string; type?: string; requestedAt: Date }, now = new Date()): string | null {
  const open = rows.filter((r) => !r.own && r.id !== current.id);
  return (open.find((r) => queueOrder(r, current, now) > 0) ?? open[0])?.id ?? null;
}

// What one approval decides (approval_subject, 0196): the record behind it with its old and new values. Null when the caller may not
// read it, or when no record of theirs is behind the approval.
type PoLines = { item_id: string; name: string; unit: string; quantity: number; unit_price: number }[];
export type ApprovalSubject =
  | { kind: "purchase_order_request"; po_id: string; number: string; supplier: string; expected_date: string | null; note: string | null; po_state: string; amount: number; owner_from: number;
      request_state: string; lines: PoLines; previous: { state: string; amount: number; expected_date: string | null; note: string | null; lines: PoLines } | null }
  // 0234: `receipt_id` null when the goods came in through Stok; the total covers the orders and receipts of the 7 days before the request.
  | { kind: "goods_receipt_review"; receipt_id: string | null; supplier: string; amount: number; owner_from: number; request_state: string; received_at: string; delivery_note: string | null; reversed: boolean;
      week_total: number; week_entries: number; lines: { name: string; unit: string; batch_no: string; expiry: string; quantity: number; unit_price: number | null }[] }
  // `blind`: counted without the system quantity. `hidden` (0230): not decided yet and this reader asked for it or counted it, so what the
  // system holds, the difference and which batches differ stay out; `lines` is then empty. `counter`: this reader counted, so decides nothing.
  | { kind: "stock_count"; count_id: string; started_at: string; threshold_pct: number; total: number; blind: boolean; hidden: boolean; counter: boolean;
      lines: { name: string; unit: string; batch_no: string; expiry: string | null; depot: string | null; system_qty: number; counted_qty: number; uncosted: boolean; value: number | null }[] }
  | { kind: "stock_disposal"; item_id: string; name: string; unit: string; batch_no: string; expiry: string | null; quantity: number; batch_qty: number; cause: string; vial: boolean;
      owner_level: boolean; uncosted: boolean; witness: string | null; depot: string | null }
  // 0247: `short` units did not arrive good; of them `lost` is asked as a loss of the sending branch.
  | { kind: "transfer_decision"; transfer_id: string; from_branch: string; to_branch: string; name: string; unit: string; batch_no: string; expiry: string | null; difference: "damaged" | "missing"; sent: number; short: number;
      lost: number; found_from: number; found_to: number; owner_level: boolean; special: boolean; uncosted: boolean; request_state: string }
  | { kind: "invoice"; invoice_id: string; number: string; issued_at: string; items: number; total: number; paid: number }
  | { kind: "invoice_line"; invoice_id: string; number: string; item: string; quantity: number; gross: number }
  | { kind: "refund"; refund_id: string; number: string | null; item: string | null; line_total: number | null; held: number;
      /** 0250; type null: from before the rules of 0249. money and cash only while it is open, given only for goodwill */
      type?: "undelivered" | "returned" | "goodwill" | "harm" | "balance" | null; cause?: "clinic" | "doctor" | "patient" | null; destination?: "balance" | "cash"; money?: number | null; cash?: number | null; /** 0471: the consultation fee that comes back */ fee?: number | null; by_paylater?: boolean; provider_method?: "paylater" | "voucher" | null; in_doubt?: boolean; unused?: number | null; /* read beside it, refund_get (0336) */ given?: number | null; returned?: number | null; goods_left?: boolean | null }
  | { kind: "receivable"; receivable_id: string; amount: number; collected: number; created_at: string }
  | { kind: "cash_shift_count"; shift_id: string; opened_at: string; counted: number; expected: number; first: number | null; threshold: number; cashier: string | null }
  | { kind: "pay_sheet"; period: string; first_day: string; last_day: string; request_state: string; people: number; seat: number; correction: number; bonus: number; deduction: number; tax: number; commission: number; amount: number; previous: { period: string; amount: number } | null }
  | { kind: "payout_batch"; batch_id: string; period: string; recipients: number; gross: number; adjustments: number; net: number; /** 0285; null: submitted before pay dates existed */ pay_on?: string | null; previous: { period: string; net: number } | null }
  | { kind: "commission_sale_attribution"; invoice_id: string; number: string; closing: string | null; guiding: string | null; closing_before: string | null; guiding_before: string | null }
  // 0255: no bill of its own: a package session
  | { kind: "commission_performer_correction"; patient_id: string; invoice_id: string | null; treatment: string; finished_at: string; number: string | null; before: string; after: string }
  | { kind: "guiding_bc_assignment"; patient_id: string; guiding: string | null; guiding_before: string | null }
  | { kind: "setting_version"; key: string; branch_id: string | null; value: unknown; before: unknown }
  | { kind: "letter_correction"; letter_id: string }
  // P19: `patient` is short because `used_by` spent `amount` of hers while their data were one; `moved` is what the undo already gave back.
  | { kind: "patient_merge_shortage"; patient_id: string; patient: string; mrn: string; used_by: string; used_by_mrn: string; amount: number; moved: number; undone_at: string }
  // 0256
  | { kind: "supplier_write_off_request"; return_id: string; supplier: string; amount: number; returned_at: string; name: string; unit: string; quantity: number; uncosted: boolean; request_state: string; credited: boolean }
  | { kind: "handover_settlement"; name: string; quantity: number; handed_at: string; cost: number; request_state: string }
  | { kind: "payment_method_correction"; receipt_id: string; number: string; shift_id: string; received_at: string; amount: number; from: string; to: string; reference: string | null; cashier: string | null; request_state: string } // 0356
  | { kind: "payment_cancellation"; receipt_id: string; number: string; bill: string; received_at: string; amount: number; tenders: { method: string; amount: number }[]; cashier: string | null; request_state: string } // 0490
  | { kind: "petty_cash_count"; branch_id: string; branch: string; counted: number; book: number; counted_at: string; threshold: number; counter: string | null }; // 0273
export async function approvalSubjects(db: pg.ClientBase, approvalIds: string[]): Promise<Map<string, ApprovalSubject>> {
  if (approvalIds.length === 0) return new Map();
  const { rows } = await db.query<{ id: string; r: ApprovalSubject | null }>(`select x.id, approval_subject(x.id) as r from unnest($1::uuid[]) as x(id)`, [approvalIds]);
  return new Map(rows.flatMap(({ id, r }): [string, ApprovalSubject][] => (r ? [[id, r]] : [])));
}
export async function approvalSubject(db: pg.ClientBase, approvalId: string): Promise<ApprovalSubject | null> {
  return (await approvalSubjects(db, [approvalId])).get(approvalId) ?? null;
}
