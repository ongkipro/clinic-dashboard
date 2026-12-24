// Permintaan Calon Pasien data (ACCESS-12, -13, -30), and the frame of the officers' other pages: the privacy officers only; the database
// decides in the reader each page calls (contact_clearing_list 0228, privacy_overview).
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type ContactDetail, contactRequest, contactRequests, type ContactRow, type ReadyFacts, readyFacts } from "../../../../modules/privacy/contacts/contacts";
import { OFFICERS } from "./labels";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type No = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "not_found" };
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];

export async function officerFrame<T>(fn: (db: Db, staffId: string) => Promise<T>): Promise<No | { kind: "ok"; ctx: RenderedContext; role: string; v: T }> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const c = rc.active.context;
  if (!(OFFICERS as readonly string[]).includes(c.actingRole)) return { kind: "forbidden", role: c.actingRole };
  try {
    return { kind: "ok", ctx: renderedContext(c), role: c.actingRole, v: await withTenantContext(await appPool(), c, (db) => fn(db, c.staffId)) };
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: c.actingRole };
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not_found" };
    throw e;
  }
}
export const loadContacts = () => officerFrame<ContactRow[]>((db) => contactRequests(db));
export const loadContact = async (id: string): Promise<Awaited<ReturnType<typeof officerFrame<{ r: ContactDetail; facts: ReadyFacts }>>>> =>
  UUID.test(id) ? officerFrame(async (db) => ({ r: await contactRequest(db, id), facts: await readyFacts(db) })) : { kind: "not_found" };
