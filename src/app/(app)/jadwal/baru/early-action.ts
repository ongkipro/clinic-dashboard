"use server";
// A read for Janji Baru, sent as a POST so that no patient id stands in an address. When it cannot be read the form simply shows no warning.
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { beforeCare } from "../../../../modules/catalog/service/before-care";
import { type BookingEarly, bookingEarly } from "../../../../modules/treatment/intervals";
import { ownRead } from "../../pemeriksaan/own-read";
import { DATE, str, UUID } from "../../pelimpahan/run";
import { logFailure } from "../../../../lib/log";

export type EarlyState = { asked?: string; early?: BookingEarly; beforeDays?: number | null }; // beforeDays: from how many days before the service asks for something (before_care)
export async function earlyAction(_: EarlyState, f: FormData): Promise<EarlyState> {
  const [patient, version, date] = [str(f, "patient"), str(f, "version"), str(f, "date")];
  const rc = await requestContext();
  if (rc.kind !== "ok" || staleContext(f, rc.active.context) || !UUID.test(patient) || !UUID.test(version) || !DATE.test(date)) return {};
  const asked = [patient, version, date].join("|");
  // two hints, each by itself: one that cannot be read does not take the other away
  const beforeDays = (await ownRead("before-care", (db) => beforeCare(db, version)))?.days ?? null;
  try {
    return { asked, beforeDays, early: await withTenantContext(await appPool(), rc.active.context, (db) => bookingEarly(db, patient, version, date)) };
  } catch (e) {
    if (!(e instanceof CommandError)) logFailure("jadwal: reader failed", e, { reader: "interval" });
    return { asked, beforeDays };
  }
}
