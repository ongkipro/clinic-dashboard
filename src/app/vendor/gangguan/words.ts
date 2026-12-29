// Times of a notice, as the console and its form read them. The picker works in WIB ("2026-12-24T19:30"); the database keeps an instant.
import type { Notice } from "../../../modules/vendor/notices/notices";
import { whenWib } from "../_lib/shell";
import { NO_NAME } from "../../../modules/vendor/home/labels";

export const HREF = "/vendor/gangguan";
const LOCAL = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** An instant as the picker's value in WIB. */
export const toPicker = (iso: string | Date) => LOCAL.format(new Date(iso)).replace(", ", "T");

export const clinicsOf = (n: Notice) => (n.audience === "all" ? "Semua klinik" : n.clinics.length === 1 ? (n.clinics[0].name ?? NO_NAME) : `${n.clinics.length} klinik`);
/** Open, but its own end has passed: a clinic no longer reads an announcement or a planned work; an incident or running work still stands there. */
export const overdue = (n: Notice, now: Date) => n.published_at !== null && n.closed_at === null && n.ends_at !== null && Date.parse(n.ends_at) < now.getTime();
export const endText = (n: Notice, now: Date) => (n.closed_at ? whenWib(n.closed_at) : n.ends_at ? `${overdue(n, now) ? "Lewat, " : ""}${whenWib(n.ends_at)}` : "Belum diketahui");
