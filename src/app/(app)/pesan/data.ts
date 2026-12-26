// Pesan data (UX-17; T-090). The database decides who reads (DEC-102): threads for the inbox roles (owner read-only), templates for the
// configuration roles and the inbox, the WABA status from T-089. Message bodies are opened on the server for the inbox roles only (W-10).
import "server-only";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { type InboxList, inboxPage, inboxThread, type TemplateList, templateList, type Thread } from "../../../modules/messaging/inbox/inbox";
import { chatNotes, quickReplies } from "../../../modules/messaging/inbox/replies";
import { outboundBacklog } from "../../../modules/messaging/outbound/outbound";
import { type WabaStatus, messageCounts, wabaStatus } from "../../../modules/messaging/waba/waba";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { branchZones } from "../active-zone";
import { guarded } from "../ringkasan/owner/guard";
import { readyFacts } from "../../../modules/privacy/contacts/contacts";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const INBOX_READERS = new Set(["owner", "central_cs", "manager", "fo_cashier", "bc"]);
export const REPLY_READERS = new Set(["owner", "admin_pusat", "central_cs", "manager", "fo_cashier", "bc"]);
export const TEMPLATE_READERS = new Set(["owner", "admin_pusat", "marketing", "central_cs", "manager", "fo_cashier", "bc", "auditor"]);
export const NUMBER_READERS = TEMPLATE_READERS;
export type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "not-found"; role?: string };

async function frame<T>(readers: Set<string>, fn: (db: Db) => Promise<T>): Promise<NotOk | ({ kind: "ok"; ctx: RenderedContext; role: string; staffId: string | null;
    allowed: readonly string[] | "*" } & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !readers.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  try {
    return await withTenantContext(await appPool(), c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole,
      staffId: c.staffId ?? null, allowed: c.allowedBranchIds, ...(await fn(db)) }));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: c.actingRole };
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_INVALID_INPUT")) return { kind: "not-found", role: c.actingRole };
    throw e;
  }
}
export const loadInbox = (filter: string, page: number) => frame(INBOX_READERS, async (db) => ({ d: (await inboxPage(db, { filter, page })) as InboxList,
  // the queue's messages without an answer (counts only; outbound_backlog admits every inbox reader and keeps to the active branch)
  unanswered: (await outboundBacklog(db)).unknown, zoneOf: await branchZones(db) }));
export async function loadThread(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(INBOX_READERS, async (db) => {
    const t = (await inboxThread(db, id)) as Thread;
    // the inbox staff a manager may hand the conversation to (staff RLS: owner / Admin Pusat / manager read the staff list; the definer
    // re-checks each is an active inbox member of the conversation's branch)
    const staff = await guarded(db, "pesan.staff", async () => (await db.query<{ id: string; name: string }>(
        `select distinct s.id, s.display_name as name from staff s
           join memberships m on m.tenant_id = s.tenant_id and m.id = s.membership_id and (m.effective_to is null or m.effective_to > now())
           left join staff_branches sb on sb.tenant_id = s.tenant_id and sb.staff_id = s.id and sb.role in ('manager','fo_cashier','bc')
           left join staff_roles r on r.tenant_id = s.tenant_id and r.staff_id = s.id and r.role = 'central_cs'
          where r.id is not null or ($1::uuid is not null and sb.branch_id = $1::uuid) order by 2, 1`, [t.conversation.branch_id])).rows) ?? [];
    return {
      t, zoneOf: await branchZones(db), facts: await readyFacts(db, t.conversation.branch_id), d: (await inboxPage(db, {})) as InboxList, notes: await chatNotes(db, id), replies: (await quickReplies(db)).replies.filter((r) => r.active),
      // routing targets: the caller's allowed branches (every branch for central_cs, which routes tenant-wide)
      branches: (await db.query(`select id, name from branches where closed_at is null order by name`)).rows as { id: string; name: string }[],
      // the open lead of the conversation, else of its patient: lead_create takes one open lead per conversation and per patient (leads_read RLS: only a
      // lead this role may read)
      lead: ((await db.query(`select id, stage from leads where (conversation_id = $1 or patient_id = any($2::uuid[])) and stage not in ('converted','lost')
          order by conversation_id is not distinct from $1::uuid desc, created_at desc limit 1`, [id, [t.patient?.id, t.conversation.patient_id].filter(Boolean)])).rows[0] ?? null) as
        { id: string; stage: string } | null,
      staff,
    };
  });
}
export const loadReplies = () => frame(REPLY_READERS, async (db) => {
  const branches = (await db.query(`select id, name, timezone from branches order by name`)).rows as { id: string; name: string; timezone: string }[];
  const active = (await db.query(`select nullif(current_setting('app.active_branch_id', true), '') b`)).rows[0].b as string | null;
  const branch = branches.find((b) => b.id === active) ?? null;
  return { d: await quickReplies(db), facts: await readyFacts(db, branch?.id ?? null), branches, branch, tz: branch?.timezone ?? "Asia/Jakarta" };
});
// The templates and whether a WhatsApp Business account exists (waba_status admits the same readers; a refusal reads as "not known", never
// as connected).
export const loadTemplates = () => frame(TEMPLATE_READERS, async (db) => {
  const d = (await templateList(db)) as TemplateList;
  return { d, waba: (await guarded(db, "pesan.waba", () => wabaStatus(db)))?.waba ?? null };
});
export const loadNumbers = () => frame(NUMBER_READERS, async (db) => ({ d: (await wabaStatus(db)) as WabaStatus, counts: await messageCounts(db) }));
