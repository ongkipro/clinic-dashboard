// In-app notifications (PR-54). Runs on the caller's client inside withTenantContext.
// raise(): from a service context (an outbox consumer turning a domain event into an
// alert, with the event id for dedupe) or from a staff action; ack(): a recipient
// acknowledges once for everyone. Database refusals come back as TD-51 CommandErrors.
import type pg from "pg";
import { CommandError, type ErrorCode } from "../../lib/command";

const CODE = /^(ERR_[A-Z_]+):/;
const KNOWN = new Set<string>(["ERR_FORBIDDEN", "ERR_NOT_FOUND"]);

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const m = CODE.exec((e as { message?: string }).message ?? "");
    if (m && KNOWN.has(m[1])) throw new CommandError(m[1] as ErrorCode);
    throw e;
  }
}

export type RaiseInput = {
  type: string;
  to: { role: string; branchId?: string } | { staffId: string };
  subjectKind: string;
  subjectId: string;
  sourceEventId?: string;
};

export async function raise(db: pg.ClientBase, n: RaiseInput): Promise<string> {
  const role = "role" in n.to ? n.to.role : null;
  const staff = "staffId" in n.to ? n.to.staffId : null;
  const branch = "role" in n.to ? (n.to.branchId ?? null) : null;
  return call(async () =>
    (await db.query<{ id: string }>(`select notification_raise($1, $2, $3, $4, $5, $6, $7) as id`, [
      n.type, role, staff, branch, n.subjectKind, n.subjectId, n.sourceEventId ?? null,
    ])).rows[0].id,
  );
}

export async function ack(db: pg.ClientBase, notificationId: string): Promise<Date> {
  return call(async () => (await db.query<{ at: Date }>(`select notification_ack($1) as at`, [notificationId])).rows[0].at);
}

/** One notice that only tells something is read by this person; it stays for the others it was sent to (0578). Work is never closed by this. */
export const read = async (db: pg.ClientBase, id: string): Promise<void> => void (await db.query(`select notification_read($1, null)`, [id]));

/** "Tandai Semua Dibaca": the news this person may see, up to the moment their page was drawn. */
export const readAll = async (db: pg.ClientBase, until: Date): Promise<number> =>
  (await db.query<{ n: number }>(`select notification_read(null, $1) as n`, [until])).rows[0].n;

export type Notification = {
  id: string;
  type: string;
  label: string;
  subjectKind: string;
  subjectId: string;
  branchId: string | null;
  createdAt: Date;
  acknowledged: { staffId: string; role: string; name: string; at: Date } | null;
  settledAt: Date | null; // 0288, 0578: the step it asked for was done elsewhere; it no longer counts
  news: boolean; // tells something and asks for nothing: it never counts in the bell
  open: boolean; // work: the step is still asked; news: this person has not read it
};

// Open for the person who asks: work until its step is done, news until they have read it. `news` comes from notification_types.
const OPEN = `n.acknowledged_at is null and n.settled_at is null and not (k.news and app_staff_id() = any(n.read_by))`;
const KINDS = `cross join lateral (select n.type = any((select notification_news())::text[]) as news) k`;

// Notifikasi (Saya) and the bell: what the acting staff member may see, newest first.
export async function list(db: pg.ClientBase, opts: { open?: boolean; part?: "work" | "news"; limit?: number } = {}): Promise<Notification[]> {
  const { rows } = await db.query(
    `select n.id, n.type, coalesce(t.label, n.type) as label, n.subject_kind, n.subject_id, n.branch_id, n.created_at,
            n.acknowledged_by, n.acknowledged_as, n.acknowledged_at, n.acknowledged_name as ack_name, n.settled_at, k.news, (${OPEN}) as is_open
       from notifications n ${KINDS}
       left join lateral (select label from notification_labels() l where l.key = n.type) t on true
      where ($1::boolean is not true or (${OPEN})) and ($3::boolean is null or k.news = $3)
      order by n.created_at desc, n.id desc limit $2`,
    [opts.open ?? false, Math.min(opts.limit ?? 50, 200), opts.part ? opts.part === "news" : null],
  );
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    label: r.label,
    subjectKind: r.subject_kind,
    subjectId: r.subject_id,
    branchId: r.branch_id,
    createdAt: r.created_at,
    acknowledged: r.acknowledged_at
      ? { staffId: r.acknowledged_by, role: r.acknowledged_as, name: r.ack_name ?? "", at: r.acknowledged_at }
      : null,
    settledAt: r.settled_at ?? null,
    news: r.news,
    open: r.is_open,
  }));
}

/** The two parts of Notifikasi: what waits for a step, and unread news. */
export const openCounts = async (db: pg.ClientBase): Promise<{ work: number; news: number }> =>
  (await db.query<{ work: number; news: number }>(`select count(*) filter (where not k.news)::int as work, count(*) filter (where k.news)::int as news from notifications n ${KINDS} where ${OPEN}`)).rows[0];

/** The number on the bell: only what asks for a step. */
export const openCount = async (db: pg.ClientBase): Promise<number> => (await openCounts(db)).work;
