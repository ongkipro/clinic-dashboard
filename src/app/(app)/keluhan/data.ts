// Keluhan data (UX-28, PR-43; T-057): the list for the acting role, one task, and the flag form's visits. The
// database decides what each role sees (DEC-066): handlers see content, other flaggers see the status of their own
// reports; the therapist and others get the permission state.
import "server-only";
import { cache } from "react";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import {
  type ComplaintDetail, type ComplaintKind, type ComplaintList, type FlagOptions, flagOptions, getComplaint, listComplaints,
} from "../../../modules/clinical/complaints/complaints";
import { complaintChatPhotos, type ContactDue, contactsDue, type Followed, followedComplaint } from "../../../modules/clinical/complaints/followed";
import { followupText } from "../../../lib/ready-messages";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { settingValue } from "../../../modules/settings/settings";
import { readyFacts } from "../../../modules/privacy/contacts/contacts";
import { visitRecord } from "../../../modules/treatment/record";
import { type Contact, contacts } from "../jadwal/janji";
import { WRITERS as BOOKERS } from "../jadwal/data";
import { FLAGGERS, NEW_DATE, READERS, ROOM_ROLES, type TriageTargets } from "./labels";
import { branchZones } from "../active-zone";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Base = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" };
// The database clock (the same clock that sets `overdue`): "time since report" and "time left" never read Date.now in render.
const dbNow = async (db: Db) => Number((await db.query(`select extract(epoch from clock_timestamp()) * 1000 as ms`)).rows[0].ms);

async function context(roles: ReadonlySet<string> = READERS) {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !roles.has(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  return { kind: "ok" as const, c };
}

export type ListData = Base | { kind: "ok"; ctx: RenderedContext; role: string; list: ComplaintList; due: ContactDue[]; nowMs: number; zoneOf: (branchId: string | null) => string };
// One read for the list and the place beside it.
export const loadList = cache(async (kind: ComplaintKind | null): Promise<ListData> => {
  const x = await context();
  if (x.kind !== "ok") return x;
  // The central CS works without an active branch: its own reports at every allowed branch.
  return withTenantContext(await appPool(), x.c, async (db) => ({
    kind: "ok" as const, ctx: renderedContext(x.c), role: x.c.actingRole, list: await listComplaints(db, null, kind), due: await contactsDue(db), nowMs: await dbNow(db), zoneOf: await branchZones(db),
  }));
});

export type DetailData = Base | { kind: "not-found" } | { kind: "ok"; ctx: RenderedContext; role: string; staffId: string; task: ComplaintDetail; nowMs: number; tz: string;
  /** What follows it (VF-2): the subject, the contact log, the photos; the photos in the patient's chat; the words to send. */ followed: Followed; chat: { id: string; at: string }[]; text: string; contact: Contact;
  /** The complaint ended with a new date to make: where the reader asks for it. "ask": tell front office, there is no finished treatment to ask from. */ control: "book" | "room" | "ask" | null };
// Kontrol gratis or Jadwal ulang only names the outcome: the appointment is made by who books, or asked for in the room (Permintaan Kontrol).
export async function controlStep(db: Db, t: ComplaintDetail, c: { actingRole: string; activeBranchId?: string }) {
  if (!t.handler || t.state !== "resolved" || !NEW_DATE.has(t.resolution_outcome ?? "")) return null;
  if (BOOKERS.includes(c.actingRole)) return "book" as const;
  if (!ROOM_ROLES.has(c.actingRole) || !t.visit_id || t.branch_id !== c.activeBranchId) return "ask" as const;
  await db.query("savepoint control_step");
  try {
    return (await visitRecord(db, t.visit_id)).items.length > 0 ? "room" as const : "ask" as const;
  } catch (e) {
    await db.query("rollback to savepoint control_step");
    if (e instanceof CommandError) return "ask" as const;
    throw e;
  }
}
export async function loadDetail(id: string): Promise<DetailData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  if (!UUID.test(id)) return { kind: "not-found" };
  try {
    return await withTenantContext(await appPool(), x.c, async (db) => {
      const task = await getComplaint(db, id);
      const followed = await followedComplaint(db, id);
      const text = followupText(await readyFacts(db, task.branch_id), "complaint_contact", { name: task.patient_name, branch: task.branch_name, booking: null });
      return {
        followed, text, chat: await complaintChatPhotos(db, id), contact: (await contacts(db, x.c.actingRole, [task.patient_id]))[task.patient_id], tz: (await branchZones(db))(task.branch_id), kind: "ok" as const, ctx: renderedContext(x.c), role: x.c.actingRole, staffId: x.c.staffId, task, nowMs: await dbNow(db), control: await controlStep(db, task, x.c) };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}

export type FlagData = Base | { kind: "ok"; ctx: RenderedContext; role: string; options: FlagOptions; branches: { id: string; name: string }[]; targets: TriageTargets; /** the zone of the branch */ tz: string };
// The central CS names a branch (`?cabang=`); everyone else flags at the active branch.
export async function loadFlag(branch: string | null): Promise<FlagData> {
  const x = await context(FLAGGERS);
  if (x.kind !== "ok") return x;
  const c = x.c;
  return withTenantContext(await appPool(), c, async (db) => {
    const branches = c.activeBranchId ? [] : (await db.query(`select id, name from branches order by name, id`)).rows as { id: string; name: string }[];
    const pick = c.activeBranchId ?? (branch && UUID.test(branch) ? branch : branches[0]?.id ?? null);
    if (!pick) return { kind: "no-branch" as const };
    try {
      const options = await flagOptions(db, pick);
      // The SET-31 response targets in force at this branch: the values complaint_due_at then runs the task on.
      const targets = await settingValue<TriageTargets>(db, "SET-31", options.branch_id);
      return { kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, options, branches, targets, tz: (await branchZones(db))(options.branch_id) };
    } catch (e) {
      if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "no-branch" as const };
      throw e;
    }
  });
}
