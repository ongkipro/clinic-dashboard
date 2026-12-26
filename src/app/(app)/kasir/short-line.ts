// The words for goods that are not there (GF-1), for the form that asks and the bill that tells.
export const number = (n: number) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 4 }).format(n);
export const shortLine = (x: { name: string; free: number; asked: number; unit: string }) => `${x.name}: ${x.free <= 0 ? "habis" : `tinggal ${number(x.free)} ${x.unit}`}, diminta ${number(x.asked)}.`;
