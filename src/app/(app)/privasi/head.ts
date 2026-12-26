// The heading of a paper of the privacy officers (ACCESS-15, breach letter): the clinic's legal name, its first branch and who prints it.
import "server-only";
import type pg from "pg";

export type PaperHead = { clinic: string; address: string | null; whatsapp: string | null; by: string };
export const paperHead = async (db: pg.ClientBase, staffId: string): Promise<PaperHead> => (await db.query<PaperHead>(
  `select t.legal_name as clinic, b.address, b.whatsapp_number as whatsapp, coalesce((select s.display_name from staff s where s.id = $1), 'Staf') as by
     from tenants t left join lateral (select address, whatsapp_number from branches x where x.tenant_id = t.id order by x.created_at, x.id limit 1) b on true
    where t.id = app_tenant_id()`, [staffId])).rows[0];
export const printedAt = () => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date())} WIB`;
