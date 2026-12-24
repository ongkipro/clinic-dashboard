// What the page of Aktivitas Mencurigakan shows: audit_unusual (owner and auditor; the database refuses every other role) and the branch menu.
import type pg from "pg";
import { unusual } from "../../../../../modules/reporting/review/review";
import type { ActivityData, ActivityQuery } from "./model";

export async function loadActivityIn(db: pg.ClientBase, q: ActivityQuery): Promise<ActivityData> {
  const data = await unusual(db, { ...q.filters, kinds: q.kind ? [q.kind] : null });
  const branches = (await db.query<{ id: string; name: string }>(`select id, name from branches order by created_at, id`)).rows;
  return { ...data, branches, people_view: q.people };
}
