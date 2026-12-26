// Notifikasi per day (WIB): "Hari ini", "Kemarin", then the date in words. The rows keep the order they came in (newest first).
const isoDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const words = new Intl.DateTimeFormat("id-ID", { dateStyle: "full", timeZone: "Asia/Jakarta" });

export function byDay<T extends { createdAt: Date }>(rows: readonly T[], now: Date): { day: string; label: string; rows: T[] }[] {
  const today = isoDay(now);
  const yesterday = isoDay(new Date(now.getTime() - 86_400_000)); // WIB has no summer time
  const days: { day: string; label: string; rows: T[] }[] = [];
  for (const r of rows) {
    const day = isoDay(r.createdAt);
    const last = days.at(-1);
    if (last?.day === day) last.rows.push(r);
    else days.push({ day, label: day === today ? "Hari ini" : day === yesterday ? "Kemarin" : words.format(r.createdAt), rows: [r] });
  }
  return days;
}
