import type { EntryNotice } from "../../modules/vendor/notices/notices";

const AT = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
const at = (d: Date) => `${AT.format(d)} WIB`;

/** What a person reads: "Pemeliharaan" with its hours, "Gangguan" with the hour it began. */
export function entryNoticeText(n: EntryNotice): { head: string; when: string } {
  if (n.kind === "incident") return { head: `Gangguan: ${n.title}`, when: `Sejak ${at(n.starts_at)}. Sedang ditangani tim KlinikMu.` };
  const until = n.ends_at ? ` sampai ${at(n.ends_at)}` : "";
  return { head: `Pemeliharaan: ${n.title}`, when: n.state === "running" ? `Sedang berjalan${until}.` : `${at(n.starts_at)}${until}.` };
}
