const day = new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: "Asia/Jakarta" });
const time = new Intl.DateTimeFormat("id-ID", { timeStyle: "short", timeZone: "Asia/Jakarta" });
/** Until when a one-time link works: "1 Januari 2027, 00.28 WIB". */
export const untilWib = (at: Date) => `${day.format(at)}, ${time.format(at)} WIB`;
