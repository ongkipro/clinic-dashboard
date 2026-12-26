// Jadwal Saya data (Saya › Jadwal Saya, 19:229; HYG-NAV-1): the acting staff member's own shifts and leave for 14 days, every branch
// (queries.ts, RLS self rows), plus, for performer roles, their own appointments at every branch where they have that role, through the
// existing calendar reader (appointments_window, which refuses any other branch), filtered to the performer. No other staff member's rows. Beside them the leave this person asked for and nobody answered yet (own_requests, 0384) and the branches where they
// work, for Ajukan Cuti atau Izin; someone who works at no branch (an Owner) has no such form.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type OwnRequest, ownRequests } from "../../../../modules/approvals/own-requests";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { myWorkBranches } from "../../../../modules/scheduling/rosters/rosters";
import { outagesMine } from "../../../../modules/scheduling/outages/outages";
import { localDate, time } from "../../jadwal/labels";
import { type MyDay, mySchedule } from "./model";
import { myAppointments, myLeave, myShifts } from "./queries";

const PERFORMERS = ["doctor", "nurse", "therapist"];
export type JadwalSaya = { kind: "redirect"; to: string } | { kind: "forbidden" } | { kind: "ok"; from: string; to: string; days: MyDay[]; appointmentsShown: boolean; tz: string;
  ctx: RenderedContext; plans: boolean; activeBranchId: string | null; workAt: { id: string; name: string }[]; asked: OwnRequest[] };

const plus = (day: string, n: number) => {
  const x = new Date(`${day}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

export async function loadJadwalSaya(): Promise<JadwalSaya> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const c = rc.active.context;
  const active = rc.active.branches.find((b) => b.id === c.activeBranchId);
  const tz = active?.timezone ?? "Asia/Jakarta"; // the branch where the person works now; WIB for someone without one
  const from = localDate(new Date(), tz);
  const to = plus(from, 13);
  return withTenantContext(await appPool(), c, async (db) => {
    const shifts = await myShifts(db, from, to);
    const leave = await myLeave(db, from, to);
    const showAppts = PERFORMERS.includes(c.actingRole) && !!c.activeBranchId;
    const appointments = showAppts ? await myAppointments(db, c.staffId, rc.active.branches, from, to) : [];
    const out = (await outagesMine(db, from, to)).map((o) => ({ date: localDate(o.from, o.timezone), text: `Dicatat tidak bisa bertugas ${time(o.from, o.timezone)} sampai ${localDate(o.until, o.timezone) === localDate(o.from, o.timezone) ? time(o.until, o.timezone) : "akhir hari"}, oleh ${o.by}` }));
    const asked = (await ownRequests(db, { state: "pending" })).rows.filter((r) => r.source === "leave_request");
    return { kind: "ok" as const, ctx: renderedContext(c), plans: c.actingRole === "owner" || c.actingRole === "admin_pusat", activeBranchId: c.activeBranchId ?? null, workAt: await myWorkBranches(db), asked, from, to, appointmentsShown: showAppts, tz, days: mySchedule({ from, to, shifts, leave, appointments, out }) };
  });
}
