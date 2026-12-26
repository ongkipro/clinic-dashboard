// How many tasks wait behind a sidebar item (NAV-3; PLAN rank 6): Persetujuan, Pesan, Lead, Booking Online Masuk, Tindak Lanjut.
// Each number is the length of the list the item opens, for the same acting role and branch, read under the caller's RLS.
// The shell asks on every full page load, so nothing here takes the tenant's `staff_access` lock, which inbox_list and
// followup_list do (HYG-AUDIT-108): those two count through the RLS policy, which calls the same readability function as the
// list (0105 inbox_readable, 0108 followups_readable). tests/ui/menu-counts.test.ts compares every count with its list.
// No name, phone number or message is read.
import type pg from "pg";
import type { Role } from "../../auth/policy";
import { withTenantContext } from "../../db/rls/context";
import { listInbox } from "../../modules/approvals/inbox";
import type { ActingContext } from "../../modules/org/identity";
import { sidebarFor } from "./nav";
import { logFailure } from "../../lib/log";

export type CountedPage = "persetujuan" | "pesan" | "lead" | "booking-online" | "tindak-lanjut" | "permintaan-kontrol" | "daftar-tunggu" | "permintaan-klinis";
export type MenuCounts = Partial<Record<CountedPage, number>>;
type Who = { role: Role; branchId: string | null };

const one = async (db: pg.ClientBase, sql: string, args: unknown[] = []) => (await db.query<{ n: number }>(sql, args)).rows[0].n;

// The three lists that show one branch at a time: how many wait at branch b.
type BranchList = "booking-online" | "permintaan-kontrol" | "daftar-tunggu";
const WAITS: Record<BranchList, string> = {
  // Online bookings waiting for the deposit or for confirmation (jadwal/daftar/model.ts onlineQueue) in the 30 local days from today.
  "booking-online": `select count(*) from appointments a where a.tenant_id = b.tenant_id and a.branch_id = b.id
        and a.channel = 'online' and a.state in ('held', 'booked') and not (a.state = 'held' and a.hold_until <= clock_timestamp())
        and a.starts_at > clock_timestamp() - interval '2 days' and a.starts_at < clock_timestamp() + interval '32 days'
        and (a.starts_at at time zone b.timezone)::date - (clock_timestamp() at time zone b.timezone)::date between 0 and 29`,
  // The patients a treatment room wants back within 7 days, or before today (jadwal/kontrol says the same number).
  "permintaan-kontrol": "select control_requests_due(b.id)",
  // The patients who were offered a slot and have not answered (jadwal/tunggu).
  "daftar-tunggu": "select count(*) from waitlist_entries w where w.tenant_id = b.tenant_id and w.branch_id = b.id and w.state = 'offered'",
};
// The branch such a list opens on, and its number: the active branch; in "Semua Cabang" the first by name where somebody waits, so no
// branch's patients stay unseen behind an empty first one. The pages ask the same question (jadwal/daftar/data.ts frame, jadwal/kontrol/data.ts).
export async function opensAt(db: Pick<pg.ClientBase, "query">, page: BranchList, branchId: string | null): Promise<{ id: string; n: number } | undefined> {
  return (await db.query<{ id: string; n: number }>(`with w as materialized (select b.id, b.name, b.code, coalesce((${WAITS[page]}), 0)::int as n from branches b
     where app_branch_allowed(b.id) and ($1::uuid is null or b.id = $1)) select id, n from w order by n > 0 desc, name, code limit 1`, [branchId])).rows[0];
}
const atBranch = (page: BranchList) => async (db: pg.ClientBase, { branchId }: Who) => (await opensAt(db, page, branchId))?.n ?? 0;

const READ: Record<CountedPage, (db: pg.ClientBase, who: Who) => Promise<number>> = {
  // The inbox itself (at most INBOX_LIMIT rows).
  persetujuan: async (db, { role }) => (await listInbox(db, role)).rows.length,
  // The conversations marked "Menunggu balasan" in the list (inbox_list awaiting_reply, 0202): no answer of a person that went out since
  // the last inbound message. A template of the worker and a failed or queued reply answer nothing.
  pesan: (db) => one(db, `select count(*)::int as n from conversations c
     where c.state = 'open' and c.last_inbound_at is not null and (c.answered_outside_at is null or c.answered_outside_at < c.last_inbound_at) and not exists (select 1 from messages m
       where m.tenant_id = c.tenant_id and m.conversation_id = c.id and m.direction = 'out' and m.status not in ('queued', 'failed')
         and (m.author_staff_id is not null or m.sent_via = 'business_app') and coalesce(m.sent_at, m.provider_at, m.created_at) >= c.last_inbound_at)`),
  // The leads nobody has answered: "Baru" of the list without those a chat already answered (0577).
  lead: (db, { branchId }) => one(db, `select count(*)::int as n from leads where stage = 'new' and first_response_at is null and ($1::uuid is null or branch_id is null or branch_id = $1)`, [branchId]),
  // The default view "Semua terbuka" (followup_list 'open'), of the active branch when there is one, at most the 200 it shows.
  "tindak-lanjut": (db, { branchId }) => one(db, `select count(*)::int as n from (select 1 from followups
     where state = 'open' and ($1::uuid is null or branch_id = $1) limit 200) f`, [branchId]),
  "booking-online": atBranch("booking-online"),
  "permintaan-kontrol": atBranch("permintaan-kontrol"),
  "daftar-tunggu": atBranch("daftar-tunggu"),
  // "Menunggu" of the branch (clinical_request_list 'pending'), for who decides; its reader takes the lock, the RLS policy asks the same question.
  "permintaan-klinis": (db, { branchId }) => one(db, `select count(*)::int as n from clinical_requests where state = 'pending' and branch_id = $1`, [branchId]),
};

const isCounted = (id: string): id is CountedPage => Object.hasOwn(READ, id);
// The two lists under Jadwal that the desk and Central CS work through: tabs, so their number stands on the tab and in that of the sidebar item.
const DESK_TABS: readonly CountedPage[] = ["permintaan-kontrol", "daftar-tunggu"];
const DESK: readonly Role[] = ["fo_cashier", "central_cs"];
// Nurse and therapist ask, the doctor and the facility head decide: a number for the first two would be about somebody else's work.
const REQUEST_DECIDERS: readonly Role[] = ["doctor", "facility_head"];
// Else only the items the role's sidebar has: a page that is a tab for it is not counted.
// Marketing reads the leads without names and answers none, so their number would ask it for nothing.
export const countedFor = (role: Role): CountedPage[] => [...sidebarFor(role).flatMap((g) => g.items.map((i) => i.id)).filter(isCounted).filter((id) => id !== "lead" || role !== "marketing").filter((id) => id !== "permintaan-klinis" || REQUEST_DECIDERS.includes(role)), ...(DESK.includes(role) ? DESK_TABS : [])];

// Each count stands alone: one that fails is left out (the menu then shows no number, never 0) and does not take the others.
export async function countMenu(db: pg.ClientBase, who: Who, read = READ): Promise<MenuCounts> {
  const out: MenuCounts = {};
  for (const id of countedFor(who.role)) {
    await db.query("savepoint menu_count");
    try {
      out[id] = await read[id](db, who);
      await db.query("release savepoint menu_count");
    } catch (e) {
      await db.query("rollback to savepoint menu_count");
      logFailure("shell: menu count failed", e, { page: id });
    }
  }
  return out;
}

// Never rejects: the shell streams it after the page (menu-count.tsx), so a slow or failed count costs no paint.
export async function menuCounts(app: pg.Pool, ctx: ActingContext): Promise<MenuCounts> {
  if (countedFor(ctx.actingRole).length === 0) return {};
  try {
    return await withTenantContext(app, ctx, (db) => countMenu(db, { role: ctx.actingRole, branchId: ctx.activeBranchId ?? null }));
  } catch (e) {
    logFailure("shell: menu counts failed", e);
    return {};
  }
}
