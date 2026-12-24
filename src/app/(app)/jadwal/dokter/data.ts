// Jadwal Dokter (q-market-1): one request in the active context. The database decides who reads and where a role may book (doctor_schedule).
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { doctorSchedule, type DoctorSchedule } from "../../../../modules/scheduling/rosters/doctors";
import { READERS } from "./schedule";

export type JadwalDokterData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "ok"; ctx: RenderedContext; role: string; schedule: DoctorSchedule };

export async function loadDoctors(): Promise<JadwalDokterData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const c = rc.active.context;
  if (!READERS.includes(c.actingRole)) return { kind: "forbidden", role: c.actingRole };
  return withTenantContext(await appPool(), c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, schedule: await doctorSchedule(db) }));
}
