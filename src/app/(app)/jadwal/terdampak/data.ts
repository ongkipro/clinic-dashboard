// Loader of Janji Terdampak and Catat Berhalangan (FF-2, 0495; PLAN rank 18): who and what is out, and the worklist of one person, room or device.
// One request in the active context; the database decides the role and the branch. Reads only.
import "server-only";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { type Branch, branchDevices, branchRooms, listBranches } from "../../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { AFFECTED_DAYS, type AffectedCause, calendar, type ResourceDown, resourcesDown } from "../../../../modules/scheduling/appointments/appointments";
import { openings, type Openings } from "../../../../modules/scheduling/booking/booking";
import { type AffectedRow, affectedWork, type Outage, outagesNow } from "../../../../modules/scheduling/outages/outages";
import { addDays } from "../daftar/data";
import { WRITERS } from "../data";
import { contacts } from "../janji";
import { isDate, parseCause } from "../janji-text";
import { localDate } from "../labels";
import { groups, type Offer, offers, type Work } from "./model";

type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "choose"; branches: Branch[] };
export type Options = { performers: { id: string; name: string; left?: boolean }[]; rooms: { id: string; name: string; active: boolean }[]; devices: { id: string; name: string; active: boolean }[] };
type Base = { ctx: RenderedContext; role: string; branches: Branch[]; branch: Branch; today: string; now: Date; options: Options; down: ResourceDown[]; out: Outage[] };
export type Query = { cabang?: string; sebab?: string; dari?: string; sampai?: string };

async function frame<T>(cabang: string | undefined, fn: (db: Db, b: Base) => Promise<T>): Promise<NotOk | ({ kind: "ok" } & Base & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  if (!WRITERS.includes(rc.active.context.actingRole)) return { kind: "forbidden", role: rc.active.context.actingRole };
  const c = rc.active.context;
  const wide = ["owner", "admin_pusat", "central_cs"].includes(c.actingRole);
  const allowed = rc.active.branches.map((b) => b.id);
  return withTenantContext(await appPool(), c, async (db) => {
    const all = await listBranches(db);
    const branches = wide ? all : all.filter((b) => allowed.includes(b.id));
    const branch = branches.find((b) => b.id === cabang) ?? branches.find((b) => b.id === c.activeBranchId) ?? (branches.length === 1 ? branches[0] : undefined);
    if (!branch && branches.length > 1) return { kind: "choose" as const, branches }; // "Semua Cabang": it asks, and never shows the first branch as if it were all
    if (!branch) return { kind: "no-branch" as const };
    const now = new Date((await db.query(`select clock_timestamp() as now`)).rows[0].now as string);
    const today = localDate(now, branch.timezone);
    const down = await resourcesDown(db, branch.id);
    const out = await outagesNow(db, branch.id);
    // The branch's performers, and those who left it while they still have bookings here (one with an announced last day is still a performer).
    const here = (await calendar(db, branch.id, today, today)).performers;
    const performers = [...here, ...down.filter((x) => x.kind === "staff" && !here.some((p) => p.id === x.id)).map((x) => ({ id: x.id, name: x.name, left: x.cause === "left" }))];
    const rooms = (await branchRooms(db, branch.id)).map((x) => ({ id: x.id, name: x.name, active: x.active }));
    const devices = (await branchDevices(db, branch.id)).map((x) => ({ id: x.id, name: x.label, active: x.active }));
    const base: Base = { ctx: renderedContext(c), role: c.actingRole, branches, branch, today, now, options: { performers, rooms, devices }, down, out };
    return { kind: "ok" as const, ...base, ...(await fn(db, base)) };
  });
}
/** The name on this branch's lists; null for another branch's or clinic's id. */
const named = (o: Options, c: AffectedCause | null) => (c && (c.kind === "staff" ? o.performers : c.kind === "room" ? o.rooms : o.devices).find((x) => x.id === c.id)?.name) || null;

const DAYS = 13; // two weeks, unless the affected appointments go on longer
export async function loadTerdampak(q: Query) {
  return frame(q.cabang, async (db, b) => {
    const tz = b.branch.timezone;
    const wanted = parseCause(q.sebab);
    const listed = named(b.options, wanted);
    const known = b.down.filter((x) => wanted && x.kind === wanted.kind && x.id === wanted.id);
    const from = isDate(q.dari) && q.dari > b.today ? q.dari : b.today;
    const last = known.map((x) => localDate(x.lastAt, tz)).reduce((a, x) => (x > a ? x : a), addDays(from, DAYS));
    const asked = isDate(q.sampai) ? q.sampai : last;
    const to = asked < from ? from : asked > addDays(from, AFFECTED_DAYS) ? addDays(from, AFFECTED_DAYS) : asked;
    const rows = wanted && (listed || wanted.kind === "staff") ? await affectedWork(db, b.branch.id, wanted, from, to) : [];
    // Somebody who left is on no list once the last visit is handed over, but the patients still have to be told: the page stays theirs as long as it has rows.
    // The desk may not read a colleague's record who no longer works here, so it gets words in place of the name.
    const gone = !listed && wanted && rows.length > 0
      ? ((await db.query(`select display_name from staff where id = $1`, [wanted.id])).rows[0]?.display_name as string | undefined) ?? "Petugas yang sudah keluar" : undefined;
    const causeName = listed ?? gone ?? "";
    const cause = causeName ? wanted : null;
    const options = gone && wanted ? { ...b.options, performers: [...b.options.performers, { id: wanted.id, name: gone, left: true }] } : b.options;
    const work: Work = groups(rows, cause?.kind ?? "staff");
    const times = await free(db, b, work.offer);
    return { options, from, to, cause, causeName, unknown: Boolean(q.sebab) && !cause, rows, work, times, contact: await contacts(db, b.role, [...new Set(rows.map((r) => r.patientId))]) };
  });
}
// Three other times for every patient whose place cannot be filled: one search per service, from the first of its days to a week after the last.
async function free(db: Db, b: Base, rows: readonly AffectedRow[]): Promise<Record<string, Offer[]>> {
  const tz = b.branch.timezone;
  const by: Record<string, Openings> = {};
  for (const id of new Set(rows.flatMap((r) => (r.versionId ? [r.versionId] : [])))) {
    const days = rows.filter((r) => r.versionId === id).map((r) => localDate(r.startsAt, tz)).sort();
    const until = addDays(days[days.length - 1], 7), most = addDays(days[0], 31);
    by[id] = await openings(db, { branchId: b.branch.id, versionId: id, from: days[0], to: until < most ? until : most });
  }
  return offers(rows, by, tz, new Date(b.now.getTime() + 30 * 60_000)); // the patient still has to come
}

/** Catat Berhalangan: `ubah` names the record whose end is changed. */
export async function loadCatat(q: { cabang?: string; sebab?: string; ubah?: string }) {
  return frame(q.cabang, async (_db, b) => {
    const cause = parseCause(q.sebab);
    return { cause: named(b.options, cause) ? cause : null, edit: b.out.find((x) => x.id === q.ubah) ?? null };
  });
}
