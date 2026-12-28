// How a chart writes its numbers: short on the axis, in full where a value is read. Functions cannot cross from a server page, so a page
// names the format. No chart library here: the reading above the plot is drawn on the server too.
const one = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
const rupiah = (v: number) => `${v < 0 ? "\u2212" : ""}Rp${whole.format(Math.abs(v))}`;
function shortRupiah(v: number): string {
  const a = Math.abs(v), sign = v < 0 ? "\u2212" : "";
  if (a >= 1e9) return `${sign}Rp${one.format(a / 1e9)} M`;
  if (a >= 1e6) return `${sign}Rp${one.format(a / 1e6)} jt`;
  if (a >= 1e3) return `${sign}Rp${one.format(a / 1e3)} rb`;
  return rupiah(v);
}
export const CHART_FORMAT = {
  rupiah: { tick: shortRupiah, full: rupiah },
  persen: { tick: (v: number) => `${one.format(v)}%`, full: (v: number) => `${one.format(v)}%` },
  jumlah: { tick: (v: number) => one.format(v), full: (v: number) => one.format(v) },
} as const;
