// Ringkasan Owner (UX-20 §1), T-109: "Perlu ditangani" — the required items, each answered by an existing, AUTHORIZED reader for the owner, or shown as
// `unavailable` with the exact reason. A missing answer is never an empty queue (Sol decision 2), and a count the reader may have truncated is never shown as
// the true count. They are matched below; the gaps are the System Map delta's "Perlu ditangani" list.
//
//   data_pasien, data_calon, kebocoran  `privacy_deadlines()` (0553) — requests about personal data not answered and breaches not told, with the time left of their 72 hours.
//   persetujuan   approvals `listInbox('owner')`  — measured (≥ the cap when `more`: shown as unavailable, not as 200).
//   lead_sla      `leadList('new','all')` → `sla_overdue` — measured; the reader lists ≤ 200 leads, so a full page is unavailable.
//   satusehat     `monitor(branch)` per branch, links `failed` / `exception` (the T-107 Klinis home's own "rejected" definition) — measured per tenant.
//   stok_klinis   `dashboard_kpi('k18').by_dim.below_min` — measured: items below their branch minimum (the label says what is counted).
//   kepatuhan     `compliance_register()` — only the status `expired` is measured (label: "sudah kedaluwarsa"); the register has no "expiring soon" window and the
//                 spec defines none, so evidence "hampir habis" is NOT counted and no threshold is invented. Reported as a gap against UX-20 §1.
//   belum_bayar   `visits_today(branch)` per branch (the Hari Ini board's own reader): OPEN visits that are `unpaid()` (payment step in progress or blocked — the predicate the visit-close guard
//                 refuses on; DEC-057 "Payment until the cashier") and were checked in BEFORE that branch's own today (the reader's `today`, in the branch timezone) — measured per tenant: a branch that cannot be read
//                 makes the item unavailable (never a partial sum). A visit with no bill yet ("belum ditagih") is NOT counted: the board reads the payment column only. The link opens the board of the
//                 first branch that has one, at the closed list of earlier days (the page switches branch).
//   selisih_transfer  `transfer_difference_list(branch)` per branch, each transfer once — the ones the Selisih part of /pembelian/transfer lists (a decision, an approval
//                 or a disposal still open). The owner has no menu row for that page, so this item is the way there; one alone opens itself. Read last: its reader takes
//                 the staff_access lock (DEC-220).
//   survei_rendah `followup_list('open','all','survey_low')` — a score of 2 or less opens this task for the branch manager; counted while it is open, on the list the link
//                 opens. The reader lists ≤ 200, so a full page is unavailable.
//   rencana_lewat `plan_unscheduled()` (0648) — running plans whose next session is due while the patient has no appointment ahead; the link opens that list.
//   izin_praktik  `listStaff` + `listCredentials` with the status the Kredensial list shows: clinical staff whose STR/SIP has expired or ends within 60 days, exactly the
//                 people the link lists (filter "Hampir atau sudah habis").
//   usulan_pengingat  a pending automation_scenario_drafts row (at most one per clinic); teks_situs `site_texts_waiting()` (0578) — what marketing proposed or wrote and the
//                 owner decides (AU-growth-vendor-8); the texts are exactly the list the link opens.
import type pg from "pg";
import { lateLeadsHref, reminderProposals, siteTexts, siteTextsHref } from "../part";
import { guarded } from "./guard";
import { type Attention, type AttentionKey, deadlineAttention } from "./model";
import { INBOX_LIMIT, listInbox } from "../../../../modules/approvals/inbox";
import { register } from "../../../../modules/compliance/compliance";
import { unscheduledPlans } from "../../../../modules/clinical/plans/plans";
import { followupList } from "../../../../modules/crm/followups/followups";
import { leadList } from "../../../../modules/crm/leads/leads";
import { monitor } from "../../../../modules/integrations/satusehat/satusehat";
import { openTransfers } from "../../../../modules/inventory/transfers/transfers";
import { credentialStatus, listCredentials } from "../../../../modules/org/licences/licences";
import { CLINICAL_ROLES, listStaff } from "../../../../modules/org/staff/staff";
import { privacyDeadlines } from "../../../../modules/privacy/deadlines";
import type { KpiResult } from "../../../../modules/reporting/dashboards/dashboards";
import { localDate } from "../../../../modules/tax/policy";
import { today as boardOf, unpaid } from "../../../../modules/visits/visits";
import type { Role } from "../../../../auth/policy";

// Only destinations that exist, admit the owner and show the matter that is counted. /persetujuan and /kepatuhan?status=expired list exactly what is counted;
// /stok/peringatan names the items that are low, per branch, with what is already on order; /lead?tahap=late lists the leads past the time to answer (the owner reads it, although the menu
// does not offer it). /satusehat shows ONE branch, so its link opens the first branch that has a failure (the page switches branch). belum_bayar opens Hari Ini in the same way;
// /kasir/terbuka lists unpaid bills of one branch, today's included, which is another population.
const LINK: Partial<Record<AttentionKey, string>> = { persetujuan: "/persetujuan", kepatuhan: "/kepatuhan?status=expired", stok_klinis: "/stok/peringatan", selisih_transfer: "/pembelian/transfer", lead_sla: lateLeadsHref(),
  survei_rendah: "/lead?segmen=tindak-lanjut&alasan=survey_low", rencana_lewat: "/kasir/paket-saldo/belum-dijadwalkan?daftar=rencana", izin_praktik: "/staf?segmen=kredensial&status=habis", usulan_pengingat: "/otomasi#usulan", teks_situs: siteTextsHref };
const LEAD_CAP = 200; // lead_list LIMIT 200 (0107): a full page may hide more
const FOLLOWUP_CAP = 200; // followup_list LIMIT 200
const none = (reason: string, key: AttentionKey): Attention => ({ key, state: "unavailable", reason });
const count = (key: AttentionKey, n: number, href = LINK[key]): Attention => (href ? { key, count: n, href } : { key, count: n });

const UNPAID_DOWN = "Papan kunjungan belum dapat dibaca untuk semua cabang";
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// Kunjungan belum bayar sebelum hari ini: one `visits_today` call per branch the context lists, each under its own savepoint. The date of a check-in is taken in THAT branch's timezone and
// compared with the reader's own `today` (also the branch's): not the server clock, and not WIB for every branch. The filter runs inside the guard, so a malformed answer (a `today` that is
// not a date, an unknown zone) is an unavailable item — never a number and never a failed screen. No branch to read is unavailable too, as for SATUSEHAT.
// lazy: `visits_today` has no LIMIT and answers every OPEN visit of the branch with the patient's name and MRN (the Hari Ini board reads the same payload); only a count leaves this function; no row or patient field is logged (on an unexpected
// failure the guard logs the reader's name and the error class, nothing else). A branch with a very large backlog of never-closed visits makes this read heavier. Upgrade path: a count-only definer — a migration, so not in this slice.
async function unpaidBeforeToday(db: pg.ClientBase, branchIds: string[]): Promise<Attention> {
  if (branchIds.length === 0) return none(UNPAID_DOWN, "belum_bayar");
  let n = 0, first: string | undefined;
  for (const id of branchIds) {
    const c = await guarded(db, "visits", async () => {
      const t = await boardOf(db, id);
      if (!DAY.test(t.today)) throw new Error("visits_today: malformed today");
      return t.visits.filter((v) => unpaid(v) && localDate(v.checkedInAt, t.timezone) < t.today).length;
    });
    if (c === null) return none(UNPAID_DOWN, "belum_bayar"); // no partial sum
    n += c;
    if (c > 0) first ??= id;
  }
  return count("belum_bayar", n, first && `/hari-ini?${new URLSearchParams({ cabang: first, tampilan: "belum-bayar" })}#hari-sebelumnya`);
}

const TRANSFER_DOWN = "Selisih transfer belum dapat dibaca untuk semua cabang";
async function openDifferences(db: pg.ClientBase, branchIds: string[]): Promise<Attention> {
  const ids = new Set<string>(); // both branches of a transfer list it
  for (const b of branchIds) {
    const rows = await guarded(db, "transfer differences", () => openTransfers(db, b));
    if (rows === null) return none(TRANSFER_DOWN, "selisih_transfer"); // no partial sum
    for (const t of rows) ids.add(t.id);
  }
  if (branchIds.length === 0) return none(TRANSFER_DOWN, "selisih_transfer");
  return count("selisih_transfer", ids.size, ids.size === 1 ? `/pembelian/transfer/${[...ids][0]}` : undefined);
}

async function endingPermits(db: pg.ClientBase): Promise<number> {
  const ids = (await listStaff(db)).filter((s) => s.active && s.roles.some((r) => CLINICAL_ROLES.includes(r.role))).map((s) => s.staffId);
  if (ids.length === 0) return 0;
  const all = await listCredentials(db, ids);
  const today = localDate(new Date(), "Asia/Jakarta");
  return ids.filter((id) => ["expiring", "expired"].includes(credentialStatus(all.filter((c) => c.staffId === id), today).kind)).length;
}

/** Also on the home of Admin Pusat, who decides it too. */
export async function proposalAttention(db: pg.ClientBase): Promise<Attention> {
  const n = await guarded(db, "reminder proposals", () => reminderProposals(db));
  return n === null ? none("Usulan pengingat belum dapat dibaca", "usulan_pengingat") : count("usulan_pengingat", n);
}

// `k18` is the summary's own K18 answer (already read for the stock-risk card): not read twice.
export async function loadAttention(db: pg.ClientBase, role: Role, branchIds: string[], k18: KpiResult | null): Promise<Attention[]> {
  const out: Attention[] = deadlineAttention(await guarded(db, "privacy deadlines", () => privacyDeadlines(db)));

  const inbox = await guarded(db, "approvals", () => listInbox(db, role));
  out.push(inbox === null ? none("Antrean persetujuan belum dapat dibaca", "persetujuan")
    : inbox.more ? none(`Lebih dari ${INBOX_LIMIT} persetujuan menunggu; jumlah pastinya belum tersedia`, "persetujuan") : count("persetujuan", inbox.rows.length));

  out.push(await unpaidBeforeToday(db, branchIds));

  out.push(k18 === null ? none("Risiko stok belum dapat dibaca", "stok_klinis") : count("stok_klinis", k18.by_dim.below_min ?? 0));

  const leads = await guarded(db, "leads", () => leadList(db, "new", "all"));
  out.push(leads === null ? none("Daftar lead belum dapat dibaca", "lead_sla")
    : leads.leads.length >= LEAD_CAP ? none(`Daftar lead penuh (${LEAD_CAP}); jumlah yang melewati batas respons belum pasti`, "lead_sla")
    : count("lead_sla", leads.leads.filter((l) => l.sla_overdue).length));

  const low = await guarded(db, "low surveys", () => followupList(db, "open", "all", "survey_low"));
  out.push(low === null ? none("Survei kepuasan belum dapat dibaca", "survei_rendah")
    : low.followups.length >= FOLLOWUP_CAP ? none(`Lebih dari ${FOLLOWUP_CAP - 1} skor rendah belum ditindaklanjuti; jumlah pastinya belum tersedia`, "survei_rendah")
    : count("survei_rendah", low.followups.length));

  const plans = await guarded(db, "plans without appointment", () => unscheduledPlans(db));
  out.push(plans === null ? none("Rencana perawatan yang belum dijadwalkan belum dapat dibaca", "rencana_lewat")
    : { ...count("rencana_lewat", plans.due), detail: `${plans.running} rencana berjalan, ${plans.booked} sudah punya janji` });

  const permits = await guarded(db, "credentials", () => endingPermits(db));
  out.push(permits === null ? none("Izin praktik staf belum dapat dibaca", "izin_praktik") : count("izin_praktik", permits));

  out.push(await proposalAttention(db));
  const texts = await guarded(db, "site texts", () => siteTexts(db));
  out.push(texts === null ? none("Teks situs yang menunggu belum dapat dibaca", "teks_situs") : count("teks_situs", texts));

  // one monitor call per branch; if any branch cannot be read the tenant total is not known
  let failed = 0;
  let firstFailed: string | undefined;
  let unreadable = false;
  for (const b of branchIds) {
    const m = await guarded(db, "satusehat", () => monitor(db, b));
    if (m === null) { unreadable = true; continue; }
    const n = Object.entries(m.links).filter(([s]) => /^(failed|exception)(:|$)/.test(s)).reduce((a, [, x]) => a + x, 0);
    if (n > 0) firstFailed ??= b;
    failed += n;
  }
  out.push(unreadable || branchIds.length === 0 ? none("Status kiriman SATUSEHAT belum dapat dibaca untuk semua cabang", "satusehat") : count("satusehat", failed, firstFailed && `/satusehat?cabang=${firstFailed}`));

  const reg = await guarded(db, "compliance", () => register(db));
  out.push(reg === null ? none("Daftar kepatuhan belum dapat dibaca", "kepatuhan")
    : count("kepatuhan", reg.filter((r) => r.status === "expired").length));

  out.splice(out.findIndex((a) => a.key === "stok_klinis") + 1, 0, await openDifferences(db, branchIds)); // shown beside the stock item, read last

  return out;
}
