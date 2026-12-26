// The two parts of Laporan Stok; the period and the branch go along.
export const stockTabs = (active: "ringkasan" | "pemakaian", keep: Record<string, string>) => {
  const q = new URLSearchParams(keep).toString();
  return [{ id: "ringkasan", label: "Ringkasan", path: "/laporan/stok" }, { id: "pemakaian", label: "Pemakaian Bahan", path: "/laporan/stok/pemakaian" }].map((t) => ({ label: t.label, href: q ? `${t.path}?${q}` : t.path, active: t.id === active }));
};
