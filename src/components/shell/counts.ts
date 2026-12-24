// How many tasks wait behind a sidebar item (NAV-3; PLAN rank 6): Persetujuan, Pesan, Booking Online Masuk, Tindak Lanjut.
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

export type CountedPage = "persetujuan" | "pesan" | "booking-online" | "tindak-lanjut";
export type MenuCounts = Partial<Record<CountedPage, number>>;
type Who = { role: Role; branchId: string | null };

const one = async (db: pg.ClientBase, sql: string, args: unknown[] = []) => (await db.query<{ n: number }>(sql, args)).rows[0].n;

const READ: Record<CountedPage, (db: pg.ClientBase, who: Who) => Promise<number>> = {
  // The inbox itself (at most INBOX_LIMIT rows).
  persetujuan: async (db, { role }) => (await listInbox(db, role)).rows.length,
  // The conversations marked "Menunggu balasan" in the list (inbox_list awaiting_reply, 0202): no answer of a person that went out since
  // the last inbound message. A template of the worker and a failed or queued reply answer nothing.
  pesan: (db) => one(db, `select count(*)::int as n from conversations c
     where c.state = 'open' and c.last_inbound_at is not null and not exists (select 1 from messages m
       where m.tenant_id = c.tenant_id and m.conversation_id = c.id and m.direction = 'out' and m.status not in ('queued', 'failed')
         and (m.author_staff_id is not null or m.sent_via = 'business_app') and coalesce(m.sent_at, m.provider_at, m.created_at) >= c.last_inbound_at)`),
  // The default view "Semua terbuka" (followup_list 'open'), of the active branch when there is one, at most the 200 it shows.
  "tindak-lanjut": (db, { branchId }) => one(db, `select count(*)::int as n from (select 1 from followups
     where state = 'open' and ($1::uuid is null or branch_id = $1) limit 200) f`, [branchId]),
  // Online bookings waiting for the deposit or for confirmation (jadwal/daftar/model.ts onlineQueue) in the 30 local days from today, at
  // the branch the list opens on: the active one, else the caller's first by name (jadwal/daftar/data.ts frame).
  "booking-online": (db, { branchId }) => one(db, `with b as (select id, tenant_id, timezone from branches where app_branch_allowed(id) order by (id = $1) desc nulls last, name, code limit 1)
     select count(*)::int as n from b join appointments a on a.tenant_id = b.tenant_id and a.branch_id = b.id
      where a.channel = 'online' and a.state in ('held', 'booked') and not (a.state = 'held' and a.hold_until <= clock_timestamp())
        and a.starts_at > clock_timestamp() - interval '2 days' and a.starts_at < clock_timestamp() + interval '32 days'
        and (a.starts_at at time zone b.timezone)::date - (clock_timestamp() at time zone b.timezone)::date between 0 and 29`, [branchId]),
};

const isCounted = (id: string): id is CountedPage => Object.hasOwn(READ, id);
// Only the items the role's sidebar has: a page that is a tab for it is not counted.
export const countedFor = (role: Role): CountedPage[] => sidebarFor(role).flatMap((g) => g.items.map((i) => i.id)).filter(isCounted);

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
      console.error("shell: menu count failed", { page: id, error: e instanceof Error ? e.name : "unknown" });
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
    console.error("shell: menu counts failed", { error: e instanceof Error ? e.name : "unknown" });
    return {};
  }
}
