// Times on the clinical pages in the zone of the branch ("08.15 WITA"), never the server's or Jakarta's (CW-6). Plain functions, safe in client code;
// the zone comes from activeZone() (active-zone.ts) in a server page.
import { ZONE } from "./hari-ini/labels";

const fmt = (iso: string, tz: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("id-ID", { ...o, timeZone: tz }).format(new Date(iso));
export const clockAt = (iso: string, tz: string) => `${fmt(iso, tz, { timeStyle: "short" })} ${ZONE[tz] ?? tz}`;
export const dayAt = (iso: string, tz: string) => fmt(iso, tz, { dateStyle: "medium" });
export const momentAt = (iso: string, tz: string) => `${fmt(iso, tz, { dateStyle: "medium", timeStyle: "short" })} ${ZONE[tz] ?? tz}`;
/** The calendar day at the branch now, as YYYY-MM-DD. */
export const todayAt = (tz: string, now = new Date()) => now.toLocaleDateString("en-CA", { timeZone: tz });
