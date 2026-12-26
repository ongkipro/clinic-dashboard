// The waiting work of two role homes that dashboard_home does not answer (N11): on Ringkasan Klinis the devices past their calibration or
// maintenance day and the clinical staff without a valid permit, on Ringkasan Apotek the transfers on their way to this branch and the items
// due for a count. Each number is read through the reader of the page it opens, so it equals that page's list. A part the role may not read
// is left out, never shown as 0. Also the rows behind the figures (lists.tsx, ADAPTIVE.md section 13): devices, staff,
// stock, purchase orders and supplier invoices, no patient.
import type pg from "pg";
import { onOrder, type OnOrder, stockAlerts, type StockAlert } from "../../../../modules/inventory/alerts/alerts";
import { countDue, type DueItem } from "../../../../modules/inventory/counts/counts";
import { listTransfers, type TransferRow } from "../../../../modules/inventory/depots/depots";
import { batchWatch, type Watch } from "../../../../modules/inventory/stock";
import { type InboxRow, listInbox } from "../../../../modules/approvals/inbox";
import type { ActingContext } from "../../../../modules/org/identity";
import { completeSet, decidable } from "../../../../modules/org/licences/licences";
import { certificateBranches, clinicalStaff, permitBranches } from "../../../../modules/org/staff/page-data";
import { listPurchaseOrders, payableOverview, type PayableOverview, type PoRow, purchasingContext } from "../../../../modules/purchasing/payables/payables";
import { issueQueue } from "../../../../modules/inventory/materials/materials";
import { rulesOpen } from "../../../../modules/pharmacy/cosmetics";
import { clinicalValuesOpen } from "../../../../modules/treatment/adopt-values";
import { openLines } from "../../../../modules/treatment/starting-values";
import { disposalView } from "../../../../modules/inventory/stock";
import { unsignedExams } from "../../../../modules/clinical/exam/unsigned";
import { prepList } from "../../../../modules/pharmacy/pharmacy";
import { coldState, logbookOverview } from "../../../../modules/safety/safety";
import { prepPatients } from "../../apotek/labels";
import { accessSample } from "../../../../modules/audit/access-check";
import { type Indicator, qualityYear } from "../../../../modules/safety/quality";
import { MONTHLY } from "../../kepatuhan/mutu/labels";
import { halfOfMonth, halfStart } from "../../kepatuhan/periods";
import { type Listed, part, siteTexts } from "../part";

/** P20: the start date of the product group rules is not chosen yet. */
export type RulesOpen = Awaited<ReturnType<typeof rulesOpen>>;
export type KlinisWaiting = {
  devices?: Listed; permits?: Listed;
  unsigned?: Listed; // drafts of earlier days or closed visits, the list Belum Ditandatangani on Antrean Dokter
  overdue?: { id: string; device: string; kind: "calibration" | "maintenance"; due: string }[]; without?: { id: string; name: string }[];
  check?: { id: string; name: string; n: number }[]; // staff with permits this person may verify now, also a renewal while the old one still holds
  rules?: RulesOpen;
  numbers?: ReturnType<typeof openLines>; // what of Angka Awal Klinis is still open in this branch (0344)
  monthly?: { month: string; access?: boolean; quality?: number }; // the finished month (YYYY-MM): what of it nobody has done yet, nothing for a month without any work
  siteTexts?: number; // texts for the site that wait for a clinical check (0578)
  approvals?: InboxRow[]; // what waits for this person in Persetujuan; late corrections have their own figure on this home
};
export type ApotekWaiting = { toPrepare?: number; incoming?: Listed; counts?: Listed; onTheWay?: TransferRow[]; due?: DueItem[]; watch?: Watch; rules?: RulesOpen; reports?: { id: string; name: string; batch_no: string }[]; cold?: { missing: number; out: number } };
type Invoice = PayableOverview["invoices"][number] & { branch_id: string };
export type PembelianWaiting = { branches?: Map<string, string>; low?: StockAlert[]; ordered?: OnOrder[]; pos?: PoRow[]; invoices?: Invoice[] };

export async function klinisWaiting(db: pg.ClientBase, c: ActingContext): Promise<KlinisWaiting> {
  const branch = c.activeBranchId;
  if (!branch) return {};
  const overdue = await part(db, async () => (await logbookOverview(db, branch, "calibration")).devices.flatMap((d) => d.schedules.filter((x) => x.overdue)
    .map((x) => ({ id: x.id, device: d.label, kind: x.kind, due: x.next_due_on }))).sort((x, y) => x.due.localeCompare(y.due)));
  const staff = await part(db, () => clinicalStaff(db, c.actingRole, c.allowedBranchIds === "*" ? [branch] : c.allowedBranchIds, branch));
  const check = staff && await part(db, async () => {
    const pending = staff.credentials.filter((x) => x.state === "pending" && !x.superseded);
    const may = await decidable(db, pending.map((x) => x.id));
    return staff.clinical.map((s) => ({ id: s.staffId, name: s.name, n: pending.filter((x) => x.staffId === s.staffId && may.get(x.id)?.ok).length })).filter((s) => s.n > 0);
  });
  const without = staff && await part(db, async () => {
    const { clinical, credentials, today } = staff;
    const mine = c.allowedBranchIds === "*" ? [branch] : c.allowedBranchIds;
    return clinical.filter((s) => !completeSet(credentials.filter((x) => x.staffId === s.staffId), today, permitBranches(s, mine), certificateBranches(s))).map((s) => ({ id: s.staffId, name: s.name }));
  });
  const approvals = await part(db, async () => (await listInbox(db, c.actingRole)).rows.filter((r) => !r.own && r.type !== "record_late_correction"));
  const monthly = await monthlyDuties(db, branch);
  return {
    monthly, siteTexts: await part(db, () => siteTexts(db)),
    unsigned: await part(db, async () => ({ n: (await unsignedExams(db, branch)).total, href: "/pemeriksaan#belum-ditandatangani" })),
    devices: overdue && { n: overdue.length, href: "/logbook?tab=calibration" },
    permits: without && { n: without.length, href: "/staf?segmen=kredensial&status=tanpa" },
    overdue, without, check, approvals, rules: await part(db, () => rulesOpen(db)), numbers: await part(db, async () => (await clinicalValuesOpen(db)).flatMap(openLines)),
  };
}

// The two duties of the facility head that come back every month (AU-money-8): the look at who opened records, and the quality counts; the survey of a half year with its
// last month. Read through the readers of the two pages, so a line is there exactly while its page says "belum". A month in which nobody else opened a record, and a
// half year without a patient, ask for nothing.
async function monthlyDuties(db: pg.ClientBase, branch: string): Promise<KlinisWaiting["monthly"]> {
  const month = (await db.query<{ m: string }>(`select to_char(date_trunc('month', clock_timestamp() at time zone timezone) - interval '1 month', 'YYYY-MM') as m from branches where id = $1`, [branch])).rows[0]?.m;
  if (!month) return undefined;
  const sample = await part(db, () => accessSample(db, month));
  const year = await part(db, () => qualityYear(db, branch, Number(month.slice(0, 4))));
  const half = halfOfMonth(month);
  const open = (i: Indicator, period: string) => !year!.results.some((r) => r.indicator === i && r.period === period);
  return {
    month, access: sample && sample.openings > 0 && sample.checks.length === 0,
    quality: !year ? undefined : year.patients[half.endsWith("1") ? 0 : 1] === 0 ? 0
      : MONTHLY.filter((i) => open(i, `${month}-01`)).length + (/-(06|12)$/.test(month) && open("satisfaction", halfStart(half)) ? 1 : 0),
  };
}

export async function apotekWaiting(db: pg.ClientBase, c: ActingContext): Promise<ApotekWaiting> {
  const branch = c.activeBranchId;
  if (!branch) return {};
  const onTheWay = await part(db, async () => (await listTransfers(db, branch, "sent")).filter((t) => t.kind === "inter" && t.to_branch_id === branch));
  const due = await part(db, async () => (await countDue(db, branch)).items.filter((i) => i.days_late >= 0));
  return {
    // the cards of Siapkan: dashboard_home counts the prescriptions alone, not the treatment materials and what a room asked for
    toPrepare: await part(db, async () => prepPatients(await prepList(db)) + (await issueQueue(db)).to_issue.length),
    incoming: onTheWay && { n: onTheWay.length, href: "/pembelian/transfer" },
    counts: due && { n: due.length, href: "/stok/opname" },
    rules: await part(db, () => rulesOpen(db)),
    // P15: carried out and not reported yet, from the day the app keeps it
    reports: await part(db, async () => (await disposalView(db, branch)).disposals.filter((x) => x.report_due).map((x) => ({ id: x.id, name: x.name, batch_no: x.batch_no }))),
    onTheWay, due, watch: await part(db, () => batchWatch(db, branch)), cold: await part(db, () => coldToday(db, branch)),
  };
}

async function coldToday(db: pg.ClientBase, branch: string) {
  const o = await logbookOverview(db, branch, "temperature");
  const hour = (await db.query<{ h: number }>(`select extract(hour from clock_timestamp() at time zone timezone)::int as h from branches where id = $1`, [branch])).rows[0]?.h ?? 0;
  return coldState(o, hour);
}

// The branches of the figures: the header's one, else every branch of the clinic. lazy: one reader call per branch (a clinic has 1 to 5).
export async function pembelianWaiting(db: pg.ClientBase, c: ActingContext): Promise<PembelianWaiting> {
  const all = await part(db, async () => (await purchasingContext(db)).branches);
  if (!all) return {};
  const branches = all.filter((b) => !c.activeBranchId || b.id === c.activeBranchId);
  const each = <T,>(fn: (id: string) => Promise<T[]>) => part(db, async () => {
    const out: T[] = [];
    for (const b of branches) out.push(...await fn(b.id)); // one connection: one query at a time
    return out;
  });
  return {
    branches: new Map(branches.map((b) => [b.id, b.name])),
    low: await part(db, async () => (await stockAlerts(db, c.activeBranchId ?? null)).alerts.filter((a) => a.kind === "low")),
    ordered: await part(db, () => onOrder(db, c.activeBranchId ?? null)),
    pos: await each(async (id) => (await listPurchaseOrders(db, id)).filter((p) => p.state === "sent" || p.state === "partially_received")),
    invoices: await each(async (id) => (await payableOverview(db, id)).invoices.filter((i) => i.state === "open").map((i) => ({ ...i, branch_id: id }))),
  };
}
