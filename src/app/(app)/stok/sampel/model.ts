// Sampel, pure: the month of the list and the way to the months beside it.
const name = new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
export const monthName = (day: string) => name.format(new Date(`${day.slice(0, 7)}-01T00:00:00Z`));
export function shiftMonth(day: string, by: number): string {
  const d = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return d.toISOString().slice(0, 7);
}
export function monthChips(month: string, today: string, branch: string | null) {
  const now = today.slice(0, 7);
  const m = month.slice(0, 7);
  const href = (x: string) => {
    const q = new URLSearchParams({ ...(branch ? { cabang: branch } : {}), ...(x === now ? {} : { bulan: x }) }).toString();
    return `/stok/sampel${q ? `?${q}` : ""}`;
  };
  return [...new Set([shiftMonth(m, -1), m, ...(m < now ? [shiftMonth(m, 1)] : []), now])].map((x) => ({ label: x === now ? "Bulan ini" : monthName(x), href: href(x), active: x === m }));
}
