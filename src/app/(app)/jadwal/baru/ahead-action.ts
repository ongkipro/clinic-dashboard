"use server";
// A read for Janji Baru and Lead Buat Janji, sent as a POST so no patient id stands in an address: upcoming appointments across branches
// (hidden branches by time alone) and open paid package sessions (wave 39 row 2). Booking roles only, the database decides.
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { logFailure } from "../../../../lib/log";
import { staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { patientAhead } from "../../../../modules/scheduling/booking/ahead";
import { str, UUID } from "../../pelimpahan/run";
import { dateLabel, dateText, localDate, time, ZONE } from "../labels";

export type AheadVisitItem = {
  id: string | null;
  day: string;
  date?: string;
  when: string;
  service: string | null;
  branch: string | null;
  performer: string | null;
  state: string | null;
};
export type AheadPackageItem = { key: string; text: string; owing: boolean }; // one service of one package
export type AheadState = { asked?: string; visits?: AheadVisitItem[]; packages?: AheadPackageItem[]; failed?: boolean };

export async function aheadAction(_: AheadState, f: FormData): Promise<AheadState> {
  const [patient, branch, tz] = [str(f, "patient"), str(f, "branch"), str(f, "tz")];
  const rc = await requestContext();
  if (rc.kind !== "ok" || staleContext(f, rc.active.context) || !UUID.test(patient) || !UUID.test(branch)) return {};
  const asked = `${patient}|${branch}`;
  const formTz = Object.hasOwn(ZONE, tz) ? tz : "Asia/Jakarta";
  try {
    const { visits, packages } = await withTenantContext(await appPool(), rc.active.context, (db) => patientAhead(db, branch, patient));
    // `booked` counts the appointments of a service over all packages (course_sources), so with several packages it is said of all of them
    const shared = (itemId: string) => packages.filter((p) => p.itemId === itemId).length > 1;
    return {
      asked,
      visits: visits.map((v) => {
        const hidden = v.branch === null;
        const zone = !hidden && v.timezone && Object.hasOwn(ZONE, v.timezone) ? v.timezone : formTz;
        const day = localDate(v.startsAt, zone);
        const when = `${time(v.startsAt, zone)} ${ZONE[zone]}`;
        return {
          id: hidden ? null : v.id,
          day,
          date: dateLabel(day),
          when,
          service: hidden ? null : v.service,
          branch: hidden ? null : v.branch,
          performer: hidden ? null : v.performer,
          state: hidden ? null : v.state,
        };
      }),
      // what is not fully paid comes first: the form shows only the first few
      packages: [...packages].sort((a, b) => Number(b.owing) - Number(a.owing)).map((p) => {
        const parts = [`${p.title ? `${p.title}: ` : ""}${p.left} sesi ${p.service} belum dipakai`];
        if (p.booked > 0) parts.push(shared(p.itemId) ? `sudah ada ${p.booked} janji untuk semua paket ${p.service}` : `sudah ada ${p.booked} janji`);
        if (p.lastDay) parts.push(`berlaku sampai ${dateText(p.lastDay)}`);
        if (p.owing) parts.push("belum lunas");
        return { key: `${p.id}:${p.itemId}`, text: parts.join(", "), owing: p.owing };
      }),
    };
  } catch (e) {
    if (!(e instanceof CommandError)) logFailure("jadwal: reader failed", e, { reader: "patient-ahead" });
    return { asked, failed: true };
  }
}
