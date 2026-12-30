// The words of an answer in Pesan (VF-1): the blanks of a quick reply, and the free times offered to a patient. Pure: no server imports.
export type ReplyFacts = { name: string | null; branch: string | null; booking: string | null };
/** What a clinic may write in a quick reply, with the words shown beside the field. */
export const BLANKS = { "{nama}": "nama pasien", "{cabang}": "nama cabang", "{link_booking}": "alamat halaman booking" } as const;
/** Fills the blanks. An unknown name goes away with the space before it; an unknown branch or address stays a visible blank to type over. */
export function fillReply(body: string, f: ReplyFacts): string {
  return body
    .replace(/ ?\{nama\}/g, (m) => (f.name ? m.replace("{nama}", () => f.name!) : ""))
    .replaceAll("{cabang}", () => f.branch ?? "[isi: nama cabang]")
    .replaceAll("{link_booking}", () => f.booking ?? "[isi: alamat booking]");
}
export const MAX_OFFERS = 3;
/** Up to three free times in the clock of the branch. The service is not named: a chat can be read by others (W-10). */
export function offerText(starts: string[], branch: string, tz: string, zone: string): string {
  const day = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: tz });
  const clock = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz });
  const line = (s: string) => `${day.format(new Date(s))} pukul ${clock.format(new Date(s))} ${zone}`;
  const list = [...starts].sort().slice(0, MAX_OFFERS).map(line);
  return list.length === 1 ? `Jam yang masih kosong di ${branch}: ${list[0]}. Apakah jam ini cocok untuk Anda?`
    : `Jam yang masih kosong di ${branch}:\n${list.map((x) => `- ${x}`).join("\n")}\nJam mana yang cocok untuk Anda?`;
}
const dayTime = (iso: string, tz: string, zone: string) => {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat("id-ID", { dateStyle: "full", timeZone: tz }).format(d);
  const clock = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz }).format(d);
  return `${day} pukul ${clock} ${zone}`;
};
export const bookedText = (start: string, branch: string, tz: string, zone: string) =>
  `Janji Anda sudah kami catat: ${dayTime(start, tz, zone)} di ${branch}. Bila perlu mengubah jadwal, balas pesan ini.`;
export const heldText = (start: string, until: string, branch: string, tz: string, zone: string) =>
  `${dayTime(start, tz, zone)} di ${branch} kami tahan sampai ${dayTime(until, tz, zone)}. Cara membayar DP kami kirim di chat ini.`;
